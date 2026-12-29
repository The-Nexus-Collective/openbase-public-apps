// Starts the finished program as a person would and fails unless it opens its window, puts its browser engine in
// place out of the package and still runs afterwards. Takes a picture of the window for whoever wants to look.
//
//   node start/check.mjs <program> <picture.png>
//
// It uses this computer's own folders and account, so it is for a build machine that is thrown away.

import { execFileSync, spawn } from 'node:child_process'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const [program, picture] = process.argv.slice(2)
if (!program || !picture) throw new Error('usage: check.mjs <program> <picture.png>')
const here = import.meta.dirname
const log = join(tmpdir(), `openbuild-start-${process.pid}.log`)

/** Per system: the window of `pid` as its size, or nothing. With `file`, also a picture of it. */
const windows = {
  darwin() {
    const tool = join(tmpdir(), `openbuild-window-${process.pid}`)
    execFileSync('swiftc', ['-o', tool, join(here, 'window.swift')], { stdio: 'inherit' })
    return (pid, file) => {
      const [id, ...size] = execFileSync(tool, [`${pid}`], { encoding: 'utf8' }).trim().split(' ')
      if (id && file) execFileSync('screencapture', ['-x', '-o', `-l${id}`, file], { stdio: 'inherit' })
      return size.join(' ')
    }
  },
  win32: () => (pid, file) => execFileSync('pwsh', ['-NoProfile', '-File', join(here, 'window.ps1'), `${pid}`, ...(file ? [file] : [])], { encoding: 'utf8' }).trim(),
  linux: () => (pid, file) => {
    let id = ''
    try {
      id = execFileSync('xdotool', ['search', '--onlyvisible', '--pid', `${pid}`], { encoding: 'utf8' }).trim().split('\n').at(-1)
    } catch {
      return ''
    }
    if (file) execFileSync('import', ['-window', id, file])
    return execFileSync('xdotool', ['getwindowgeometry', id], { encoding: 'utf8' }).split('Geometry: ')[1].trim()
  },
}[process.platform]

const shown = windows()
const out = openSync(log, 'w')
const child = spawn(program, [], { stdio: ['ignore', out, out] })
closeSync(out)
let ended = ''
child.on('error', (error) => (ended = error.message))
child.on('exit', (code, signal) => (ended = `it exited with ${signal ?? code}`))
const said = () => readFileSync(log, 'utf8')

/** The first answer of `ask` that is not empty; an error once the program ends or `seconds` have passed. */
async function until(what, seconds, ask) {
  const from = Date.now()
  while (Date.now() - from < seconds * 1000) {
    if (ended) throw new Error(`no ${what}: ${ended}`)
    const answer = ask()
    if (answer) {
      console.log(`${what} after ${((Date.now() - from) / 1000).toFixed(1)} s: ${answer}`)
      return
    }
    await sleep(500)
  }
  throw new Error(`no ${what} within ${seconds} s`)
}

try {
  await until('window', 90, () => shown(child.pid))
  await until('browser engine', 300, () => /browser engine \S+ installed in \d+/.exec(said())?.[0])
  await sleep(5000)
  if (ended) throw new Error(`the program did not stay open: ${ended}`)
  console.log(`still open: ${shown(child.pid)}`)
  // macOS gives pictures only to who may record the screen; the check itself does not need one.
  try {
    shown(child.pid, picture)
  } catch (error) {
    console.log(`no picture of the window: ${error.message}`)
  }
} finally {
  console.log(`--- what the program said\n${said().slice(-8000)}\n---`)
  child.kill('SIGKILL')
}
