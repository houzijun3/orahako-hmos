import { defineLazyPlugin } from "@orahako/sdk"
import { studentInfoManifest, studentInfoNavSpec, studentInfoTitleDictionary } from "./meta"

export const lazyStudentInfoPlugin = defineLazyPlugin({
  manifest: studentInfoManifest,
  pages: [
    {
      id: "index",
      route: "student-info",
      title: "学生信息",
      titleKey: "pageTitle",
      capability: "studentProfile",
      parent: "me",
      dictionary: studentInfoTitleDictionary,
    },
  ],
  navigation: [studentInfoNavSpec],
  load: () => import("./index"),
})

export default lazyStudentInfoPlugin
