// Navigation owns the editor lifetime. A data refresh can only replace the
// snapshot for the current vault; it doesn't navigate or reset the editor.
export class VaultLoad {
  private selected: string | null = null
  private revision = 0

  select(id: string | null, reset: () => void): void {
    if (this.selected === id) return
    this.selected = id
    this.revision++
    reset()
  }

  isSelected(id: string): boolean { return this.selected === id }

  refresh(id: string): (() => boolean) | null {
    if (this.selected !== id) return null
    const revision = ++this.revision
    return () => this.selected === id && this.revision === revision
  }
}
