// Cálculo puro: UTM, média do GPS, etiqueta, DXF e ZIP. Sem tela, para poder testar no Node.

// ---------- UTM (SIRGAS 2000 / GRS80), série de Krüger ----------
export const fusoDe = (lon) => Math.floor((lon + 180) / 6) + 1

export function latLonParaUtm(lat, lon, fuso = fusoDe(lon)) {
  const f = 1 / 298.257222101, n = f / (2 - f), k0 = 0.9996
  const A = (6378137 / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64)
  const alfa = [n / 2 - (2 * n ** 2) / 3 + (5 * n ** 3) / 16, (13 * n ** 2) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240]
  const fi = (lat * Math.PI) / 180, dl = ((lon - (fuso * 6 - 183)) * Math.PI) / 180
  const c = (2 * Math.sqrt(n)) / (1 + n)
  const t = Math.sinh(Math.atanh(Math.sin(fi)) - c * Math.atanh(c * Math.sin(fi)))
  const xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t))
  let e = eta, y = xi
  alfa.forEach((a, i) => {
    const j = 2 * (i + 1)
    e += a * Math.cos(j * xi) * Math.sinh(j * eta)
    y += a * Math.sin(j * xi) * Math.cosh(j * eta)
  })
  return { e: 500000 + k0 * A * e, n: k0 * A * y + (lat < 0 ? 10000000 : 0), fuso }
}

// ---------- Média das leituras ----------
const mediana = (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

// leituras: [{ lat, lon, acc }]. Fica com as de melhor precisão, tira as que pularam
// para longe das outras e faz a média dando mais peso às melhores.
export function mediaGps(leituras) {
  if (!leituras.length) return null
  const melhor = Math.min(...leituras.map((l) => l.acc))
  const boas = leituras.filter((l) => l.acc <= melhor * 1.5 + 0.5)
  const fuso = fusoDe(boas[0].lon)
  const pts = boas.map((l) => ({ ...l, ...latLonParaUtm(l.lat, l.lon, fuso) }))
  const me = mediana(pts.map((p) => p.e)), mn = mediana(pts.map((p) => p.n))
  const d = pts.map((p) => Math.hypot(p.e - me, p.n - mn))
  const corte = Math.max(1, 3 * mediana(d))
  const usados = pts.filter((_, i) => d[i] <= corte)
  let w = 0, lat = 0, lon = 0
  for (const p of usados) { const k = 1 / Math.max(p.acc, 0.5) ** 2; w += k; lat += k * p.lat; lon += k * p.lon }
  return { lat: lat / w, lon: lon / w, acc: mediana(usados.map((p) => p.acc)), usadas: usados.length, total: leituras.length }
}

export const nivel = (acc) => (acc <= 5 ? 'bom' : acc <= 10 ? 'medio' : 'ruim')

// ---------- Etiqueta ----------
export const temMT = (p) => p.rede === 'MT' || p.rede === 'MT+BT'
export const temBT = (p) => p.rede === 'BT' || p.rede === 'MT+BT'
export const PREFIXO = { existente: '', novo: '(1)', realocar: '(2)', retirar: '(3)' }
export const utmDe = (p, fuso) => latLonParaUtm(p.lat, p.lon, fuso)
const sete = (v) => String(Math.round(v)).padStart(7, '0')
export const coordTexto = (u) => `(${sete(u.e)},${sete(u.n)})`
const limpo = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

export function linhasEtiqueta(p, fuso) {
  const pre = PREFIXO[p.situacao] ?? '', L = []
  const estr = [temMT(p) && (p.mt ?? []).join(' '), temBT(p) && (p.bt ?? []).join(' ')].filter(Boolean).join(' | ')
  const principal = [limpo(p.poste), estr].filter(Boolean).join(' ')
  if (p.trafo === 'sim' && limpo(p.csi)) L.push(`CSI: ${limpo(p.csi).toUpperCase()}`)
  if (principal) L.push(pre + principal)
  if (p.material) L.push(`POSTE ${p.material.toUpperCase()}`)
  if (p.trafo === 'sim') L.push(`${pre}${p.trafoTipo === 'tri' ? 'TT' : p.trafoTipo === 'mono' ? 'TM' : 'TRAFO'}${p.kva ? `${p.kva}KVA` : ''}`)
  for (const [campo, nome] of [['cf', 'CF'], ['cs', 'CS'], ['pr', 'PR']]) if (temMT(p) && Number(p[campo]) > 0) L.push(`${pre}${p[campo]}x${nome}`)
  if (p.ater) L.push(`${pre}ATER`)
  if (p.estai) L.push(`${pre}ESTAI`)
  if (p.ip) L.push(`${pre}IP`)
  const ramais = [['mono', 'MONO'], ['bi', 'BIF'], ['tri', 'TRIF']].filter(([k]) => Number(p[`ramal_${k}`]) > 0).map(([k, n]) => `${p[`ramal_${k}`]}x${n}`)
  if (ramais.length) L.push(`RAMAL ${ramais.join(' ')}`)
  if (limpo(p.obs)) L.push(`OBS: ${limpo(p.obs)}`)
  L.push(coordTexto(utmDe(p, fuso)), limpo(p.num))
  return L
}

// vãos: liga cada ponto ao ponto de onde a rede vem
export function vaos(pontos, fuso) {
  const por = new Map(pontos.map((p) => [p.id, p]))
  return pontos.filter((p) => p.de && por.has(p.de) && p.de !== p.id).map((p) => {
    const a = utmDe(por.get(p.de), fuso), b = utmDe(p, fuso)
    const trena = Number(String(p.vao ?? '').replace(',', '.')) || null
    return { de: por.get(p.de), ate: p, a, b, gps: Math.hypot(a.e - b.e, a.n - b.n), trena }
  })
}

export function listaTexto(lev, pontos) {
  const L = [`LEVANTAMENTO: ${lev.nome}`, lev.municipio && `Município: ${lev.municipio}`, `UTM SIRGAS 2000, fuso ${lev.fuso}${pontos[0]?.lat >= 0 ? 'N' : 'S'}`, ''].filter((x) => x !== undefined && x !== '' || x === '')
  const v = new Map(vaos(pontos, lev.fuso).map((x) => [x.ate.id, x]))
  for (const p of pontos) {
    const u = utmDe(p, lev.fuso), x = v.get(p.id)
    L.push(`${p.num}   E ${Math.round(u.e)}   N ${Math.round(u.n)}   (erro ±${p.acc.toFixed(0)} m)`)
    L.push(...linhasEtiqueta(p, lev.fuso).slice(0, -2).map((l) => `   ${l}`))
    if (x) L.push(`   Vão ${x.de.num}-${p.num}: ${x.trena ? `${String(x.trena).replace('.', ',')} m na trena` : `${x.gps.toFixed(0)} m pelo GPS`}`)
    L.push('')
  }
  return L.filter((x) => x !== null && x !== false && x !== undefined).join('\r\n')
}

// ---------- DXF R12 ----------
export function gerarDxf(lev, pontos) {
  const o = [], g = (...a) => { for (let i = 0; i < a.length; i += 2) o.push(a[i], a[i + 1]) }
  const num = (v) => v.toFixed(3)
  const linha = (cam, x1, y1, x2, y2) => g(0, 'LINE', 8, cam, 10, num(x1), 20, num(y1), 30, '0.0', 11, num(x2), 21, num(y2), 31, '0.0')
  const texto = (cam, x, y, h, t) => g(0, 'TEXT', 8, cam, 10, num(x), 20, num(y), 30, '0.0', 40, h, 1, t)
  const U = pontos.map((p) => utmDe(p, lev.fuso))
  const xs = U.length ? U.map((u) => u.e) : [0], ys = U.length ? U.map((u) => u.n) : [0]
  g(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSBASE', 10, '0.0', 20, '0.0', 30, '0.0',
    9, '$EXTMIN', 10, num(Math.min(...xs) - 30), 20, num(Math.min(...ys) - 30), 30, '0.0',
    9, '$EXTMAX', 10, num(Math.max(...xs) + 60), 20, num(Math.max(...ys) + 30), 30, '0.0', 0, 'ENDSEC')
  const camadas = [['0', 7], ['POSTE', 7], ['ETIQUETA', 5], ['VAO_MT', 1], ['VAO_BT', 3], ['COTA_VAO', 7]]
  g(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, '0.0', 0, 'ENDTAB')
  g(0, 'TABLE', 2, 'LAYER', 70, camadas.length)
  for (const [n, c] of camadas) g(0, 'LAYER', 2, n, 70, 0, 62, c, 6, 'CONTINUOUS')
  g(0, 'ENDTAB', 0, 'TABLE', 2, 'STYLE', 70, 1, 0, 'STYLE', 2, 'STANDARD', 70, 0, 40, '0.0', 41, '1.0', 50, '0.0', 71, 0, 42, '2.0', 3, 'txt', 4, '', 0, 'ENDTAB', 0, 'ENDSEC')
  // POE = existente (cheio), PI = novo (vazado), POSTE_RETIRAR = com diagonal
  g(0, 'SECTION', 2, 'BLOCKS')
  for (const b of ['POE', 'PI', 'POSTE_RETIRAR']) {
    g(0, 'BLOCK', 8, '0', 2, b, 70, 0, 10, '0.0', 20, '0.0', 30, '0.0', 3, b)
    linha('0', -1, -0.6, 1, -0.6); linha('0', 1, -0.6, 1, 0.6); linha('0', 1, 0.6, -1, 0.6); linha('0', -1, 0.6, -1, -0.6)
    if (b === 'POE') g(0, 'SOLID', 8, '0', 10, '-1.0', 20, '-0.6', 30, '0.0', 11, '1.0', 21, '-0.6', 31, '0.0', 12, '-1.0', 22, '0.6', 32, '0.0', 13, '1.0', 23, '0.6', 33, '0.0')
    if (b === 'POSTE_RETIRAR') linha('0', -1, -0.6, 1, 0.6)
    g(0, 'ENDBLK', 8, '0')
  }
  g(0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES')
  for (const v of vaos(pontos, lev.fuso)) {
    linha(temMT(v.ate) ? 'VAO_MT' : 'VAO_BT', v.a.e, v.a.n, v.b.e, v.b.n)
    texto('COTA_VAO', (v.a.e + v.b.e) / 2, (v.a.n + v.b.n) / 2 + 0.6, '1.5', v.trena ? `${String(v.trena).replace('.', ',')}m` : `${v.gps.toFixed(0)}m (GPS)`)
  }
  pontos.forEach((p, i) => {
    const u = U[i], bloco = p.situacao === 'novo' ? 'PI' : p.situacao === 'retirar' ? 'POSTE_RETIRAR' : 'POE'
    g(0, 'INSERT', 8, 'POSTE', 2, bloco, 10, num(u.e), 20, num(u.n), 30, '0.0')
    const L = linhasEtiqueta(p, lev.fuso), h = 1.5, passo = 2.5
    linha('ETIQUETA', u.e, u.n, u.e + 5, u.n + 4)
    L.forEach((t, k) => texto('ETIQUETA', u.e + 5.5, u.n + 4 + (L.length - 1 - k) * passo, h, t))
  })
  g(0, 'ENDSEC', 0, 'EOF')
  return latin1(o.join('\r\n') + '\r\n')
}

// DXF antigo usa a página de código do Windows, não UTF-8
function latin1(s) {
  const t = s.replace(/[–—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
  return Uint8Array.from(t, (c) => (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63))
}

// ---------- ZIP sem compressão ----------
const TAB = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = TAB[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

export function gerarZip(arquivos, agora = new Date()) {
  const partes = [], central = []; let pos = 0, tamCentral = 0
  const hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | (agora.getSeconds() >> 1)
  const dia = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate()
  const cab = (n, campos) => { const b = new Uint8Array(n), v = new DataView(b.buffer); let i = 0; for (const [t, x] of campos) { t === 4 ? v.setUint32(i, x, true) : v.setUint16(i, x, true); i += t } return b }
  for (const { nome, bytes } of arquivos) {
    const nm = new TextEncoder().encode(nome), crc = crc32(bytes), T = bytes.length
    const comum = [[2, 20], [2, 0x800], [2, 0], [2, hora], [2, dia], [4, crc], [4, T], [4, T], [2, nm.length], [2, 0]]
    partes.push(cab(30, [[4, 0x04034b50], ...comum]), nm, bytes)
    central.push(cab(46, [[4, 0x02014b50], [2, 20], ...comum, [2, 0], [2, 0], [2, 0], [4, 0], [4, pos]]), nm)
    pos += 30 + nm.length + T; tamCentral += 46 + nm.length
  }
  return [...partes, ...central, cab(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, arquivos.length], [2, arquivos.length], [4, tamCentral], [4, pos], [2, 0]])]
}
