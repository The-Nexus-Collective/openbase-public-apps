// electron-builder's resedit writes a four-part ProductVersion string, even for
// a three-part release. Keep the numeric fields and use the exact feed string.
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const [pkg, file, version] = process.argv.slice(2)
const builder = createRequire(path.resolve(pkg, 'package.json')).resolve('app-builder-lib/package.json')
const { NtExecutable, NtExecutableResource, Resource } = createRequire(builder)('resedit')
const exe = NtExecutable.from(await readFile(file))
const resources = NtExecutableResource.from(exe)
const infos = Resource.VersionInfo.fromEntries(resources.entries)
if (!infos.length) throw new Error('Missing Windows version resource')
for (const info of infos) {
  for (const language of info.getAllLanguagesForStringValues()) {
    const { ProductVersion } = info.getStringValues(language)
    if (ProductVersion !== version && ProductVersion !== `${version}.0`) {
      throw new Error(`Unexpected Windows product version ${ProductVersion}, expected ${version}`)
    }
    info.setStringValues(language, { ProductVersion: version })
  }
  info.outputToResourceEntries(resources.entries)
}
resources.outputResource(exe)
await writeFile(file, Buffer.from(exe.generate()))
