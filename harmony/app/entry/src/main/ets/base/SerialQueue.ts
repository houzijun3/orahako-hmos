/** An instance owns its queue; failures do not poison later operations. */
export class SerialQueue {
  private tail: Promise<void> = Promise.resolve()
  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation, operation)
    this.tail = result.then(() => {}, () => {})
    return result
  }
}
