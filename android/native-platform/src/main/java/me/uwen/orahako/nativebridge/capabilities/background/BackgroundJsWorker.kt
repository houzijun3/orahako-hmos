package me.uwen.orahako.nativebridge.capabilities.background

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.uwen.orahako.nativebridge.NativeCapabilityState
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.TimeUnit

data class BackgroundScheduleSpec(
    val key: BackgroundTaskKey,
    val workName: String,
    val tag: String,
    val intervalMinutes: Long,
    val requiresNetwork: Boolean,
)

interface BackgroundWorkScheduler {
    fun schedulePeriodic(spec: BackgroundScheduleSpec)
    fun scheduleOnce(spec: BackgroundScheduleSpec)
    fun cancel(workName: String, tag: String)
    fun inspectWork(workName: String, tag: String): List<Map<String, Any?>> = emptyList()
}

internal class WorkManagerBackgroundWorkScheduler(context: Context) : BackgroundWorkScheduler {
    private val appContext = context.applicationContext

    override fun schedulePeriodic(spec: BackgroundScheduleSpec) {
        val request = PeriodicWorkRequestBuilder<BackgroundJsWorker>(
            spec.intervalMinutes,
            TimeUnit.MINUTES,
        )
            .setConstraints(constraints(spec.requiresNetwork))
            .setInputData(inputData(spec.key))
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 5, TimeUnit.MINUTES)
            .addTag(spec.tag)
            .addTag(BackgroundJsWorker.TAG)
            .build()
        WorkManager.getInstance(appContext).enqueueUniquePeriodicWork(
            spec.workName,
            ExistingPeriodicWorkPolicy.UPDATE,
            request,
        )
    }

    override fun scheduleOnce(spec: BackgroundScheduleSpec) {
        val request = OneTimeWorkRequestBuilder<BackgroundJsWorker>()
            .setConstraints(constraints(spec.requiresNetwork))
            .setInputData(inputData(spec.key))
            .addTag(spec.tag)
            .addTag(BackgroundJsWorker.TAG)
            .build()
        WorkManager.getInstance(appContext).enqueue(request)
    }

    override fun cancel(workName: String, tag: String) {
        val wm = WorkManager.getInstance(appContext)
        wm.cancelUniqueWork(workName)
        wm.cancelAllWorkByTag(tag)
    }

    override fun inspectWork(workName: String, tag: String): List<Map<String, Any?>> =
        runCatching {
            val wm = WorkManager.getInstance(appContext)
            wm.getWorkInfosByTag(tag).get(2, TimeUnit.SECONDS).map { info ->
                buildMap<String, Any?> {
                    put("id", info.id.toString())
                    put("state", info.state.name)
                    put("runAttemptCount", info.runAttemptCount)
                    put("stopReason", info.stopReason)
                    if (info.nextScheduleTimeMillis in 1L until Long.MAX_VALUE) {
                        put("nextScheduleTime", Instant.ofEpochMilli(info.nextScheduleTimeMillis).toString())
                    }
                }
            }
        }.getOrDefault(emptyList())

    private fun constraints(requiresNetwork: Boolean): Constraints = Constraints.Builder().apply {
        if (requiresNetwork) setRequiredNetworkType(NetworkType.CONNECTED)
    }.build()

    private fun inputData(key: BackgroundTaskKey): Data = Data.Builder()
        .putString(BackgroundJsWorker.INPUT_PLUGIN_ID, key.pluginId)
        .putString(BackgroundJsWorker.INPUT_TASK_ID, key.taskId)
        .build()
}

/**
 * Generic WorkManager worker that executes any plugin-registered JS background
 * task inside an isolated QuickJS runtime.
 */
class BackgroundJsWorker(context: Context, params: WorkerParameters) :
    CoroutineWorker(context, params) {

    companion object {
        const val TAG = "orahako_background_js"
        const val INPUT_PLUGIN_ID = "pluginId"
        const val INPUT_TASK_ID = "taskId"
        private const val LOG_TAG = "OrahakoBackgroundJsWorker"
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val pluginId = inputData.getString(INPUT_PLUGIN_ID) ?: return@withContext Result.failure()
        val taskId = inputData.getString(INPUT_TASK_ID) ?: return@withContext Result.failure()
        val key = BackgroundTaskKey(pluginId, taskId)
        val stateStore = NativeCapabilityState(applicationContext, BackgroundTasksCapability.ID)
        val startedMs = System.currentTimeMillis()
        val attemptAt = Instant.ofEpochMilli(startedMs).toString()

        fun recordExecution(outcome: String, error: String? = null) {
            val obj = JSONObject()
                .put("lastAttemptAt", attemptAt)
                .put("durationMs", (System.currentTimeMillis() - startedMs).coerceAtLeast(0L))
                .put("outcome", outcome)
            if (!error.isNullOrBlank()) obj.put("error", error)
            BackgroundTaskStore.saveExecutionRecord(stateStore, key, obj)
        }

        val task = BackgroundTaskStore.load(stateStore, key)
            ?: return@withContext Result.success()
        if (!task.enabled) {
            recordExecution("disabled")
            return@withContext Result.success()
        }

        val scriptStorage = FileBackgroundScriptStorage(applicationContext)
        val script = scriptStorage.loadScript(key)
        if (script.isNullOrBlank()) {
            Log.w(LOG_TAG, "Missing background script for task $pluginId/$taskId")
            recordExecution("missing_script", "Background script file not found")
            return@withContext Result.failure()
        }

        val bridge = AndroidBackgroundHostBridge(
            context = applicationContext,
            pluginId = task.pluginId,
            onDiagnostics = { diagJson ->
                BackgroundTaskStore.saveDiagnostics(stateStore, key, diagJson)
            },
        )

        try {
            when (
                BackgroundJsRuntime.execute(
                    pluginId = task.pluginId,
                    taskId = task.taskId,
                    script = script,
                    payloadJson = task.payload.toString(),
                    bridge = bridge,
                    timeoutMs = task.timeoutMs,
                )
            ) {
                BackgroundExecutionOutcome.SUCCESS -> {
                    recordExecution("success")
                    Result.success()
                }
                BackgroundExecutionOutcome.SKIPPED -> {
                    recordExecution("skipped")
                    Result.success()
                }
                BackgroundExecutionOutcome.RETRY -> {
                    recordExecution("retry")
                    Result.retry()
                }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            val detail = buildString {
                append(error.javaClass.simpleName)
                if (!error.message.isNullOrBlank()) {
                    append(": ")
                    append(error.message)
                }
            }
            Log.e(LOG_TAG, "QuickJS background task failed: ${task.taskId}", error)
            recordExecution("error", detail)
            Result.retry()
        }
    }
}
