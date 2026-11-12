/** The shared mailboxes the app noted, one per line as "name: address, address". */
export function parseSenders(text: string | null | undefined): Array<{ name: string; addresses: string[] }> {
  return (text ?? '')
    .split('\n')
    .map((line) => {
      const at = line.lastIndexOf(': ')
      return at < 0 ? null : { name: line.slice(0, at).trim(), addresses: line.slice(at + 2).split(',').map((a) => a.trim()).filter(Boolean) }
    })
    .filter((m): m is { name: string; addresses: string[] } => !!m && m.addresses.length > 0)
}
