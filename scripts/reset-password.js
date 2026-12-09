/*
 * Set the password, having forgotten the password.
 *
 * The app will only let you change it if you can produce the old one, which
 * is no use at all when the old one is the thing you have lost. This is the
 * way back in, and it deliberately lives on the machine: anyone who can run
 * it already has the database in their hands, so it gives away nothing that
 * was not already given.
 *
 * Every device is signed out, here and everywhere else. That is not a side
 * effect to be worked around — the sessions are signed with a secret that
 * rotates with the password, which is what makes a change of password mean
 * anything.
 *
 *   node scripts/reset-password.js "three plain words and a number"
 *
 * Quote it, or the shell will eat the spaces.
 */
import { setPassword } from '../server/lib/auth.js'
import { backupNow } from '../server/lib/backup.js'

const password = process.argv[2]

if (!password) {
  console.log('Give it the new password, in quotes:')
  console.log('  node scripts/reset-password.js "amber otter canvas 47"')
  console.log('\nEight characters at least. Every signed-in device will have to sign in again.')
  process.exit(1)
}

if (password.length < 8) {
  console.log(`That is ${password.length} characters; it needs at least 8.`)
  process.exit(1)
}

// The database is the valuable part, and this writes to it.
const backup = backupNow()
if (backup?.path) console.log(`  backed up: ${backup.path}`)

setPassword(password)
console.log('\n  Password set.')
console.log('  Every device is now signed out — sign in again with the new one.')
console.log('  Change it any time in Settings, where it will ask for this one first.\n')
