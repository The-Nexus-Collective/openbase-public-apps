export type VaultDialog = 'editor' | 'create' | 'vaultLabel' | 'delete' | 'passkey' | 'move' | 'share' | 'remove' | 'rotate'
export type DialogErrors = Partial<Record<VaultDialog, string>>

export class DialogAttempts {
  private active = new Map<VaultDialog, symbol>()

  begin(dialog: VaultDialog): () => boolean {
    const attempt = Symbol()
    this.active.set(dialog, attempt)
    return () => this.active.get(dialog) === attempt
  }

  close(dialog: VaultDialog): void { this.active.delete(dialog) }
  reset(): void { this.active.clear() }
}
