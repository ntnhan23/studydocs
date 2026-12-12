// Khoá phòng phía trình duyệt, phải khớp từng byte với core/src/lock.rs
import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { scrypt } from '@noble/hashes/scrypt.js'

export const DOWN = 0; export const UP = 1; const PROOF = 2
const bytes = (s) => new TextEncoder().encode(s)
export const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16))
export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')

export function deriveKey (password, salt) {
  const key = scrypt(bytes(password.trim().normalize('NFC')), salt, { N: 2 ** 15, r: 8, p: 1, dkLen: 32 })
  const aad = (dir, room) => new Uint8Array([dir, room >> 8, room & 255])
  const seal = (dir, room, msg) => {
    const n = crypto.getRandomValues(new Uint8Array(12)); const c = chacha20poly1305(key, n, aad(dir, room)).encrypt(msg)
    const out = new Uint8Array(12 + c.length); out.set(n); out.set(c, 12); return out
  }
  return {
    seal,
    open (dir, room, b) { try { return chacha20poly1305(key, b.slice(0, 12), aad(dir, room)).decrypt(b.slice(12)) } catch { return null } },
    proof: (sid) => hex(seal(PROOF, sid, bytes('studydocs')))
  }
}
