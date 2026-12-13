// Differential check: ignore().checkIgnore() against `git check-ignore`
const fs = require('fs')
const path = require('path')
const os = require('os')
const {spawnSync} = require('child_process')
const ignore = require('..')

let seed = Number(process.argv[2] || 1)
const rounds = Number(process.argv[3] || 20)
const rnd = () => {
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const distinct = new Set()
let gitIgnored = 0
const pick = a => a[Math.floor(rnd() * a.length)]

const LIT = ['a', 'b', 'ab', 'A', 'c', '.', '-', '!', '^', ']', ' ', '#', '{', '}', '(', ')', '+', '$', '|', ',', ':', '=', '<', '\t', '&', '~', '1']
const CLS = ['[ab]', '[!a]', '[^a]', '[a-c]', '[c-a]', '[]a]', '[!]a]', '[[:alpha:]]', '[[:upper:]]', '[![:lower:]]', '[[:digit:]a]', '[a-]', '[-a]', '[!-a]', '[\\]]', '[a\\-c]', '[\\a-c]', '[a/b]', '[[]', '[[a]', '[[:a]', '[a', '[', '[]', '[!]', '[.-a]', '[*]', '[?]', '[!/]', '[[:space:]]', '[[:punct:]]', '[+--]', '[A-Z]', '[^^]', '[a^]', '[a!]', '[a-c-e]']
const ESC = ['\\a', '\\*', '\\?', '\\[', '\\ ', '\\\\', '\\!', '\\#', '\\.', '\\]', '\\$', '\\{', '\\-', '\\(']
const WILD = ['*', '*', '?', '**', '***']

const genPattern = () => {
  const segs = 1 + Math.floor(rnd() * 3.4)
  const out = []
  for (let i = 0; i < segs; i ++) {
    const n = 1 + Math.floor(rnd() * 3.5)
    let s = ''
    if (rnd() < 0.2) {
      s = pick(['**', '*', '**', '***', '?'])
    } else {
      for (let j = 0; j < n; j ++) {
        const r = rnd()
        s += r < 0.45 ? pick(LIT) : r < 0.7 ? pick(WILD) : r < 0.85 ? pick(CLS) : pick(ESC)
      }
    }
    out.push(s)
  }
  let p = out.join('/')
  if (rnd() < 0.15) p = '/' + p
  if (rnd() < 0.2) p += '/'
  if (rnd() < 0.04) p += '  '
  return p
}

const PCH = ['a', 'b', 'c', 'A', '.', '-', '!', '^', ']', '[', ' ', '#', '*', '?', '\\', '{', '(', '+', '$', '1', ':', '&']
const word = (min, max) => {
  let s = ''
  const n = min + Math.floor(rnd() * (max - min + 1))
  for (let i = 0; i < n; i ++) s += pick(PCH)
  return s
}
// A path the pattern is likely to match
const instantiate = p => {
  let out = ''
  for (let i = 0; i < p.length; i ++) {
    const c = p[i]
    if (c === '\\') out += p[++ i] || ''
    else if (c === '*') {
      let k = i
      while (p[k + 1] === '*') k ++
      out += k > i ? pick(['', 'a', 'a/b', 'a/b/c', word(1, 2)]) : word(0, 2)
      i = k
    } else if (c === '?') out += pick(PCH)
    else if (c === '[') {
      const e = p.indexOf(']', i + 2)
      out += pick(PCH)
      if (e > 0) i = e
    } else out += c
  }
  return out.trim() === out ? out : out
}
const clean = p => {
  const dir = p[p.length - 1] === '/'
  const s = p.split('/').filter(x => x && x !== '.' && x !== '..' && x.toLowerCase() !== '.git' && x !== '.gitignore')
  return s.length ? s.join('/') + (dir ? '/' : '') : ''
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'))
spawnSync('git', ['init', '-q'], {cwd: root})

const found = {}
let total = 0
for (let r = 0; r < rounds; r ++) {
  const icase = r % 2 === 0
  const sets = []
  for (let d = 0; d < 1500; d ++) {
    const rules = [genPattern()]
    if (rnd() < 0.3) rules.push('!' + (rnd() < 0.5 ? genPattern() : rules[0].replace(/^[!]/, '')))
    const dir = `r${r}d${d}`
    fs.mkdirSync(path.join(root, dir))
    fs.writeFileSync(path.join(root, dir, '.gitignore'), rules.join('\n') + '\n')
    const paths = new Set()
    for (let k = 0; k < 14; k ++) {
      const q = pick(rules).replace(/^!/, '')
      let p = k < 9 ? instantiate(q) : [word(1, 2), word(1, 2)].slice(0, 1 + (k % 2)).join('/')
      if (k % 4 === 3) p = word(1, 1) + '/' + p
      if (k % 5 === 4) p += '/' + word(1, 2)
      if (k % 7 === 6) p += '/'
      p = clean(p).replace(/\/$/, '')
      if (p) paths.add(p)
    }
    sets.push({dir, rules, paths: [...paths]})
  }
  const input = sets.map(s => s.paths.map(p => `${s.dir}/${p}\0`).join('')).join('')
  const res = spawnSync('git', ['-c', `core.ignorecase=${icase}`, 'check-ignore', '--no-index', '-v', '-n', '-z', '--stdin'], {cwd: root, input, maxBuffer: 1 << 30})
  if (res.status > 1) { console.log(res.stderr.toString()); process.exit(2) }
  const f = res.stdout.toString().split('\0')
  let i = 0
  for (const s of sets) {
    const ig = ignore({ignorecase: icase}).add(s.rules.join('\n') + '\n')
    for (const p of s.paths) {
      const [src, , pat, name] = f.slice(i, i + 4)
      i += 4
      if (name !== `${s.dir}/${p}`) { console.log('out of step', name, s.dir, p); process.exit(2) }
      const git = !!src && pat[0] !== '!'
      let ours
      try { ours = ig.checkIgnore(p).ignored } catch (e) { ours = `throws ${e.message}` }
      total ++
      distinct.add(JSON.stringify(s.rules))
      if (git) gitIgnored ++
      if (ours !== git) {
        const key = JSON.stringify(s.rules)
        if (!found[key]) found[key] = {rules: s.rules, path: p, git, ours, icase}
      }
    }
  }
  fs.readdirSync(root).filter(x => x !== '.git').forEach(x => fs.rmSync(path.join(root, x), {recursive: true}))
}

const known = r => r.some(p =>
  /^!?[^*?[\\]*[^*?[\\/]\*\*+(\/|$)/.test(p)        // globstar right after a literal prefix
  || /\*\*\\\/|\\\/\*\*/.test(p))                   // globstar beside an escaped slash
// Positive controls: the README's own known differences, through the same calls
for (const [rule, p] of [['a**/b', 'axy/z/b'], ['**\\/b', 'x/y/b'], ['x\\/**/b', 'x/y/z/b'], ['a/*', 'a/b']]) {
  fs.mkdirSync(path.join(root, 'ctl'), {recursive: true})
  fs.writeFileSync(path.join(root, 'ctl', '.gitignore'), rule + '\n')
  const out = spawnSync('git', ['-c', 'core.ignorecase=false', 'check-ignore', '--no-index', '-v', '-n', '-z', '--stdin'], {cwd: root, input: `ctl/${p}\0`}).stdout.toString().split('\0')
  console.log('CONTROL', JSON.stringify({rule, p, git: out, ours: ignore({ignorecase: false}).add(rule).checkIgnore(p).ignored}))
}
const seen = [...distinct].map(x => JSON.parse(x))
console.log('KNOWN-SHAPED', seen.filter(known).length, JSON.stringify(seen.filter(known).slice(0, 12)))
console.log('SAMPLE', JSON.stringify(seen.slice(0, 25)))
const all = Object.keys(found).map(k => found[k])
const rest = all.filter(x => !known(x.rules)).sort((a, b) => a.rules.join('').length - b.rules.join('').length)
console.log(`${total} comparisons, ${distinct.size} distinct rule sets, ${gitIgnored} paths ignored by git, ${all.length} rule sets differ, ${rest.length} outside the README's list`)
rest.slice(0, 120).forEach(x => console.log(JSON.stringify(x)))
