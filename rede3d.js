import { vaos, redeDoVao, alturaPoste, temMT, temBT, lerItem } from './core.js'
// Postes e cabos em 3D, desenhados direto na placa de vídeo dentro do mapa. Medidas em metros, x = leste, y = norte.
// Padrão tirado de fotos de obra no Ceará e dos kits de estrutura (PE-31, PE-35, PE-38): cruzeta T e meio-beco de 1,90 m,
// beco de 1,70 m, U com um fio só no pino de topo, S1 = 1 roldana, S2 = 2 roldanas, S4 = duas armações de 2.
// montar() é cálculo puro, para testar no Node; camada3D() é a parte da tela.

// parte enterrada pela norma: um décimo do comprimento mais 0,60 m, no mínimo 1,50 m
export const alturaLivre = (p) => { const l = alturaPoste(p); return l - Math.max(1.5, l / 10 + 0.6) }

// "NB3.1" -> cruzeta N, bifásica, tipo 3, derivação. Letra que o app não conhece vira N.
export function lerMT(cod) {
  const m = /^([NMBUD])(B?)(\d)(\.\d)?/.exec(String(cod).toUpperCase().replace(/\s/g, ''))
  return m ? { let: m[1], bif: !!m[2], tipo: Math.min(4, Math.max(1, +m[3])), deriv: !!m[4] } : { let: 'N', bif: false, tipo: 1, deriv: false }
}
// quantas armações e quantas roldanas em cada uma. Sem ficha, o comum: duas armações de 2.
export function lerBT(lista) {
  let n = 0, rol = 0
  for (const x of lista ?? []) { const t = +(/^S(\d)/.exec(lerItem(x).cod.toUpperCase())?.[1] ?? 2); n += t >= 4 ? 2 : 1; rol = Math.max(rol, t === 1 ? 1 : 2) }
  return n ? { n: Math.min(4, n), rol } : { n: 2, rol: 2 }
}

const COR = { concreto: [190, 186, 175], cruzeta: [176, 172, 162], furo: [70, 68, 64], fibra: [205, 208, 200], madeira: [118, 88, 60], metal: [150, 157, 163], aco: [128, 133, 138], porcelana: [74, 52, 44], polimero: [92, 98, 106], trafo: [150, 158, 160], escuro: [48, 50, 53], vidro: [255, 236, 190] }
const BRACOS = { N: [-0.95, 0.95], M: [-0.45, 1.45], B: [-0.12, 1.58], D: [-0.95, 0.95] }, FASES = { N: [-0.85, 0, 0.85], M: [-0.37, 0.5, 1.37], B: [0.25, 0.88, 1.5], D: [-0.85, 0, 0.85], U: [0] }
const fasesDe = (e) => (e.let === 'U' || !e.bif ? FASES[e.let] : [FASES[e.let][0], FASES[e.let][2]])
const DESCE = 0.75, CADEIA = 0.42, ROL = 0.2 // distância entre níveis de cruzeta, tamanho da cadeia de isoladores, entre roldanas

const V = { mais: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], menos: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], vezes: (a, k) => [a[0] * k, a[1] * k, a[2] * k], ponto: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cruz: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], um: (a) => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n] } }
const Z = [0, 0, 1]

// Lista de triângulos. Cada vértice = eixo (fica no lugar) + folga (pode engrossar de longe, para dar para ver).
class Malha {
  constructor() { this.n = 0; this.f = new Float32Array(8 * 6000); this.b = new Int8Array(this.f.buffer) }
  vert(e, d, n, c) {
    if ((this.n + 1) * 8 > this.f.length) { const f = new Float32Array(this.f.length * 2); f.set(this.f); this.f = f; this.b = new Int8Array(f.buffer) }
    const i = this.n++ * 8, k = i * 4; this.f.set(e, i); this.f.set(d, i + 3)
    this.b[k + 24] = n[0] * 127; this.b[k + 25] = n[1] * 127; this.b[k + 26] = n[2] * 127; this.b[k + 28] = c[0]; this.b[k + 29] = c[1]; this.b[k + 30] = c[2]; this.b[k + 31] = -1
  }
  // quatro cantos [eixo, folga]; a normal sai do próprio desenho, virada para o lado de "fora"
  quad(a, b, c, d, cor, fora) {
    const P = [a, b, c, d].map(([e, o]) => V.mais(e, o)); let n = V.um(V.cruz(V.menos(P[2], P[0]), V.menos(P[3], P[1]))); if (V.ponto(n, fora) < 0) n = V.vezes(n, -1)
    for (const [e, o] of [a, b, c, a, c, d]) this.vert(e, o, n, cor)
  }
  // caixa no quadro local: x ao longo de "ex", y ao longo de "ey"
  caixa(e, ex, ey, [x0, x1], [y0, y1], [z0, z1], cor) {
    const p = (x, y, z) => [e, [ex[0] * x + ey[0] * y, ex[1] * x + ey[1] * y, z]], n = (v) => V.vezes(v, -1)
    this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), cor, Z); this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0), p(x0, y1, z0), cor, n(Z))
    this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), cor, n(ey)); this.quad(p(x0, y1, z0), p(x1, y1, z0), p(x1, y1, z1), p(x0, y1, z1), cor, ey)
    this.quad(p(x0, y0, z0), p(x0, y1, z0), p(x0, y1, z1), p(x0, y0, z1), cor, n(ex)); this.quad(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1), cor, ex)
  }
  // peça torneada: perfil [[distância, raio]...] a partir de "de", na direção "dir"
  torno(e, de, dir, perfil, cor, lados = 6) {
    const a = V.um(Math.abs(dir[2]) > 0.9 ? [1, 0, 0] : V.cruz(dir, Z)), b = V.cruz(dir, a), R = Array.from({ length: lados + 1 }, (_, i) => { const t = (i / lados) * 2 * Math.PI; return V.mais(V.vezes(a, Math.cos(t)), V.vezes(b, Math.sin(t))) })
    for (let j = 1; j < perfil.length; j++) {
      const [t0, r0] = perfil[j - 1], [t1, r1] = perfil[j], c0 = V.mais(de, V.vezes(dir, t0)), c1 = V.mais(de, V.vezes(dir, t1)), sobe = V.vezes(dir, r0 - r1), h = Math.abs(t1 - t0)
      const N = R.map((q) => V.um(V.mais(V.vezes(q, h), sobe))), K0 = R.map((q) => V.mais(c0, V.vezes(q, r0))), K1 = R.map((q) => V.mais(c1, V.vezes(q, r1)))
      for (let i = 0, k = 1; i < lados; i++, k++) {
        if (r0) { this.vert(e, K0[i], N[i], cor); this.vert(e, K0[k], N[k], cor); this.vert(e, K1[k], N[k], cor) } // ponta fechada tem só um triângulo
        if (r1) { this.vert(e, K0[i], N[i], cor); this.vert(e, K1[k], N[k], cor); this.vert(e, K1[i], N[i], cor) }
      }
    }
  }
}

// Cabos: fita que sempre olha para a câmera. tipo 0 = alumínio nu, 1 = multiplexado, 2 = isolado preto, 3 = aço
class Fios {
  constructor() { this.v = [] }
  // pts: [[eixo, folga]...]
  linha(pts, raio, tipo) {
    const P = pts.map(([e, o]) => V.mais(e, o)); let s = 0; const S = P.map((p, i) => (s += i ? Math.hypot(...V.menos(p, P[i - 1])) : 0))
    const T = P.map((_, i) => V.um(V.menos(P[Math.min(P.length - 1, i + 1)], P[Math.max(0, i - 1)])))
    for (let i = 1; i < P.length; i++) for (const [k, l] of [[i - 1, -1], [i - 1, 1], [i, 1], [i - 1, -1], [i, 1], [i, -1]]) { const [e, o] = pts[k], g = T[k]; this.v.push(e[0], e[1], e[2], o[0], o[1], o[2], g[0], g[1], g[2], l, S[k], raio, tipo) }
  }
  // vão com barriga de parábola
  vao(a, b, barriga, raio, tipo, n = 14) {
    this.linha(Array.from({ length: n + 1 }, (_, i) => { const t = i / n, m = (x, y) => x + (y - x) * t; return [[m(a[0][0], b[0][0]), m(a[0][1], b[0][1]), m(a[0][2], b[0][2]) - 4 * barriga * t * (1 - t)], [0, 1, 2].map((j) => m(a[1][j], b[1][j]))] }), raio, tipo)
  }
  // rabicho: curva pelos pontos a -> meio -> b, todos no mesmo poste
  curva(e, a, meio, b, raio, tipo, n = 8) { this.linha(Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [e, [0, 1, 2].map((j) => u * u * a[j] + 2 * u * t * meio[j] + t * t * b[j])] }), raio, tipo) }
}

// Junta as direções que seguem em frente (desvio até 60 graus); o que sobra é derivação. A primeira é a que traz a rede.
function agrupar(dirs) {
  const L = [...dirs], G = []
  while (L.length) {
    let melhor = null; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { const c = V.ponto(L[i].d, L[j].d); if (c < -0.5 && (!melhor || c < melhor.c - 1e-6)) melhor = { c, i, j } }
    const g = melhor ? [L[melhor.i], L[melhor.j]] : [L[0]]; g.forEach((x) => L.splice(L.indexOf(x), 1))
    // "frente" aponta no sentido em que a rede segue: assim o lado do beco não troca de um poste para o outro
    const vem = g.find((x) => x.vem), vai = g.find((x) => !x.vem), f = vem && vai ? V.menos(vai.d, vem.d) : vai ? vai.d : V.vezes(vem.d, -1)
    G.push({ dirs: g, frente: V.um(f) })
  }
  return G.sort((a, b) => b.dirs.some((x) => x.vem) - a.dirs.some((x) => x.vem) || b.dirs.length - a.dirs.length)
}
// lado do nível em que existe cabo de verdade: é dele que sai a descida para o trafo ou a derivação
const rumo = (g) => (g.dirs.find((x) => !x.vem) ?? g.dirs[0])?.d ?? g.frente
const direita = (f) => [f[1], -f[0], 0]

function fuste(m, f, base, p, H, along, atrav) {
  const forca = +(/^\s*(\d+)/.exec(p.poste ?? '')?.[1] ?? 300), topo = forca >= 600 ? [0.17, 0.13] : [0.14, 0.11], mat = p.material ?? ''
  if (mat && mat !== 'concreto DT') {
    const r = (z) => topo[0] * 0.55 + (H - z) * (mat === 'metálico' ? 0.004 : 0.0095), cor = { 'de fibra': COR.fibra, 'de madeira': COR.madeira, metálico: COR.metal }[mat] ?? COR.concreto, L = 12
    const aro = (z, i) => { const t = (i / L) * 2 * Math.PI; return [[base[0], base[1], z], [Math.cos(t) * r(z), Math.sin(t) * r(z), 0]] }
    for (let i = 0; i < L; i++) { const t = ((i + 0.5) / L) * 2 * Math.PI; m.quad(aro(0, i), aro(0, i + 1), aro(H, i + 1), aro(H, i), cor, [Math.cos(t), Math.sin(t), 0]); m.quad([[base[0], base[1], H], [0, 0, 0]], aro(H, i), aro(H, i + 1), [[base[0], base[1], H], [0, 0, 0]], cor, Z) }
    return { a: r, l: r }
  }
  // Duplo T: lado largo 28 mm por metro, lado estreito 20 mm por metro. O lado largo tem furos em cima e cavas embaixo.
  const a = (z) => topo[0] / 2 + (H - z) * 0.014, l = (z) => topo[1] / 2 + (H - z) * 0.01
  const P = (x, y, z, fundo = 0) => { const X = x * a(z), Y = y * (l(z) - fundo); return [[base[0], base[1], z], [along[0] * X + atrav[0] * Y, along[1] * X + atrav[1] * Y, 0]] }, c = COR.concreto
  m.quad(P(-1, -1, H), P(1, -1, H), P(1, 1, H), P(-1, 1, H), c, Z)
  for (const s of [-1, 1]) {
    m.quad(P(s, -1, 0), P(s, 1, 0), P(s, 1, H), P(s, -1, H), c, V.vezes(along, s))
    const fora = V.vezes(atrav, s), face = (x0, x1, z0, z1) => m.quad(P(x0, s, z0), P(x1, s, z0), P(x1, s, z1), P(x0, s, z1), c, fora)
    const inicio = H - 3.4; let z = 0.25; face(-1, 1, 0, z)
    while (z + 1.2 < inicio) {
      const z1 = Math.min(inicio, z + 1.55), k = 0.62, fu = (y) => l(y) * 0.55
      const q = (x, zz, d) => P(x, s, zz, d ? fu(zz) : 0), funda = [158, 154, 144]
      face(-1, -k, z, z1); face(k, 1, z, z1); m.quad(q(-k, z, 1), q(k, z, 1), q(k, z1, 1), q(-k, z1, 1), funda, fora)
      for (const t of [-1, 1]) m.quad(q(t * k, z, 0), q(t * k, z, 1), q(t * k, z1, 1), q(t * k, z1, 0), funda, V.vezes(along, -t))
      m.quad(q(-k, z, 0), q(k, z, 0), q(k, z, 1), q(-k, z, 1), c, Z); m.quad(q(-k, z1, 0), q(k, z1, 0), q(k, z1, 1), q(-k, z1, 1), funda, [0, 0, -1])
      face(-1, 1, z1, Math.min(H, z1 + 0.12)); z = z1 + 0.12
    }
    face(-1, 1, z, H)
    for (let h = H - 0.1; h > inicio + 0.1; h -= 0.1) { const o = (x, zz) => { const [e, d] = P(x * 0.011 / a(zz), s, zz, -0.002); return [e, d] }; f.quad(o(-1, h - 0.011), o(1, h - 0.011), o(1, h + 0.011), o(-1, h + 0.011), COR.furo, fora) }
  }
  return { a, l }
}

const pilar = (m, e, de, cor = COR.porcelana) => m.torno(e, de, Z, [[0, 0.028], [0.06, 0.03], [0.07, 0.072], [0.12, 0.034], [0.135, 0.072], [0.19, 0.034], [0.205, 0.06], [0.3, 0.026], [0.31, 0]], cor)
const cadeia = (m, e, de, dir) => m.torno(e, de, dir, [[0, 0.012], [0.07, 0.014], [0.085, 0.052], [0.14, 0.02], [0.16, 0.055], [0.22, 0.02], [0.24, 0.052], [0.32, 0.013], [CADEIA, 0.012]], COR.polimero)

const merc = (lon, lat) => [(lon + 180) / 360, (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360]

export function montar(pontos, fuso) {
  const grosso = new Malha(), fino = new Malha(), fios = new Fios(), faixas = new Map(), resumo = new Map()
  if (!pontos.length) return { grosso, fino, fios, faixas, resumo, origem: null }
  // plano local no mesmo sistema do mapa (Mercator), para o poste cair em cima do ponto
  const M = pontos.map((p) => merc(p.lon, p.lat)), mx = M.reduce((t, a) => t + a[0], 0) / M.length, my = M.reduce((t, a) => t + a[1], 0) / M.length, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * my))), porMetro = 1 / (2 * Math.PI * 6371008.8 * Math.cos(lat))
  const origem = { x: mx, y: my, porMetro }, no = new Map(pontos.map((p, i) => [p.id, { p, x: (M[i][0] - mx) / porMetro, y: -(M[i][1] - my) / porMetro, H: alturaLivre(p), mt: [], bt: [] }]))

  const trechos = []
  for (const v of vaos(pontos, fuso)) {
    const A = no.get(v.de.id), B = no.get(v.ate.id), comp = Math.hypot(B.x - A.x, B.y - A.y); if (comp < 0.5) continue // dois postes no mesmo lugar: não há vão para desenhar
    const d = [(B.x - A.x) / comp, (B.y - A.y) / comp, 0], r = redeDoVao(v), t = { v, A, B, comp, r }
    for (const k of ['mt', 'bt']) if (r[k]) { t[k] = [{ d }, { d: V.vezes(d, -1), vem: true }]; A[k].push(t[k][0]); B[k].push(t[k][1]) }
    trechos.push(t)
  }

  for (const n of no.values()) {
    const { p, H } = n, i0 = grosso.n, j0 = fino.n, comMT = temMT(p) || n.mt.length > 0, comBT = temBT(p) || n.bt.length > 0
    const G = agrupar(n.mt), Gb = agrupar(n.bt), frente = G[0]?.frente ?? Gb[0]?.frente ?? [0, 1, 0], dir = direita(frente), base = [n.x, n.y, 0]
    // com MT o poste fica atravessado (lado largo na direção da cruzeta); só com BT, alinhado com a rede. Igual ao DXF.
    const s = fuste(grosso, fino, base, p, H, comMT ? dir : frente, comMT ? frente : dir), naFrente = (z) => (comMT ? s.l(z) : s.a(z)), noLado = (z) => (comMT ? s.a(z) : s.l(z))
    const info = { H, mt: [], bt: 0, zBT: null }; resumo.set(p.id, info)
    let fundo = H // até onde a MT desceu

    if (comMT) {
      const E = (p.mt ?? []).map((x) => lerMT(lerItem(x).cod)), principal = E.find((x) => !x.deriv) ?? null, outras = E.filter((x) => x !== principal)
      const niveis = (G.length ? G : [{ dirs: [], frente }]).map((g, i) => ({ g, e: (i ? outras.shift() : principal) ?? { let: principal?.let === 'U' ? 'U' : 'N', bif: !!principal?.bif, tipo: g.dirs.length === 1 ? 3 : 1, deriv: i > 0 } }))
      for (const e of outras) niveis.push({ e, g: { dirs: [], frente: e.deriv ? dir : frente } })
      let z = H - 0.1, acima = null
      for (const { g, e } of niveis) {
        const f = g.frente, r = direita(f), fs = fasesDe(e), eixo = (zz) => [n.x, n.y, zz], loc = (x, y, zz) => [r[0] * x + f[0] * y, r[1] * x + f[1] * y, zz], meia = Math.max(naFrente(z), Math.abs(V.ponto(f, frente)) > 0.7 ? 0 : noLado(z)), circ = e.let === 'D' ? 2 : 1
        const lados = [...new Set(g.dirs.map((x) => (V.ponto(x.d, f) >= 0 ? 1 : -1)))]
        if (e.tipo === 4 || !lados.length) for (const k of e.tipo === 3 ? [-1] : [1, -1]) if (!lados.includes(k)) lados.push(k)
        info.mt.push({ let: e.let, tipo: e.tipo, fios: fs.length * circ, z })
        g.presas = []
        for (let c = 0; c < circ; c++) {
          const zc = z - c * 0.9, A = eixo(zc), top = 0.0575
          if (e.let === 'U') {
            // pino de topo preso no lado do poste; no fim de linha a cadeia sai do próprio poste
            const y = meia + 0.02
            if (e.tipo < 3) { grosso.torno(A, loc(0, y, -0.12), Z, [[0, 0.014], [0.34, 0.014]], COR.aco, 6); pilar(grosso, A, loc(0, y, 0.2)); g.presas.push({ pega: () => loc(0, y, 0.5), i: 0, c }) }
            else {
              for (const x of g.dirs.length ? g.dirs : [{ d: f }]) cadeia(grosso, A, V.vezes(x.d, meia), x.d)
              const pega = (d) => V.vezes(d, meia + CADEIA); g.presas.push({ pega, i: 0, c })
              if (g.dirs.length === 2) fios.curva(A, pega(g.dirs[0].d), loc(noLado(zc) + 0.75, 0, -0.1), pega(g.dirs[1].d), 0.005, 0)
            }
            continue
          }
          const dupla = e.tipo > 1, ys = dupla ? [meia + 0.05, -meia - 0.05] : [meia + 0.05], [b0, b1] = BRACOS[e.let]
          for (const y of ys) { grosso.caixa(A, r, f, [b0, b1], [y - 0.045, y + 0.045], [-top, top], COR.cruzeta) }
          for (const x of [-0.05, 0.05]) fino.caixa(A, r, f, [x - 0.012, x + 0.012], [-meia - 0.12, meia + 0.12], [-0.012, 0.012], COR.aco)
          fs.forEach((x, i) => {
            if (e.tipo <= 2) {
              for (const y of ys) pilar(grosso, A, loc(x, y, top))
              g.presas.push({ i, c, x, pega: (d) => loc(x, dupla ? Math.sign(V.ponto(d, f) || 1) * ys[0] : ys[0], top + 0.3) })
              if (dupla) fios.linha([[A, loc(x, ys[0], top + 0.3)], [A, loc(x, ys[1], top + 0.3)]], 0.005, 0)
            } else {
              // encabeçamento: cadeia na direção do cabo e o rabicho passando por cima, como nas fotos
              const sai = (d) => { const k = V.ponto(d, f) >= 0 ? 1 : -1; return loc(x, k * (meia + 0.095), 0) }, pega = (d) => V.mais(sai(d), V.vezes(d, CADEIA)), ds = lados.map((k) => g.dirs.find((q) => (V.ponto(q.d, f) >= 0 ? 1 : -1) === k)?.d ?? V.vezes(f, k))
              for (const d of ds) cadeia(grosso, A, sai(d), d)
              if (ds.length === 2) fios.curva(A, pega(ds[0]), loc(x, 0, 0.6), pega(ds[1]), 0.005, 0)
              g.presas.push({ i, c, x, pega })
            }
          })
          if (e.tipo >= 3) pilar(grosso, A, loc(fs.at(-1) - 0.12, ys[0], top)) // um isolador de apoio do rabicho, como no kit
          if (!c && niveis[0].g === g) for (const [q, tipo] of [[Math.max(+p.cf || 0, +p.cs || 0), 'ch'], [+p.pr || 0, 'pr']]) for (let k = 0; k < Math.min(q, fs.length); k++) {
            const x = fs[k] + (tipo === 'pr' ? 0.16 : -0.16), y = -meia - (dupla ? 0.13 : 0.05)
            if (!dupla) fino.caixa(A, r, f, [x - 0.02, x + 0.02], [y, ys[0]], [-0.08, -0.06], COR.aco)
            if (tipo === 'pr') grosso.torno(A, loc(x, y, -0.36), Z, [[0, 0.02], [0.03, 0.045], [0.07, 0.03], [0.1, 0.045], [0.14, 0.03], [0.17, 0.045], [0.21, 0.03], [0.26, 0.012], [0.3, 0]], COR.polimero, 6)
            else { grosso.torno(A, loc(x, y, -0.32), Z, [[0, 0.025], [0.04, 0.05], [0.1, 0.03], [0.16, 0.05], [0.24, 0.025], [0.27, 0]], COR.porcelana, 6); fino.torno(A, loc(x, y - 0.08, -0.38), V.um(loc(0, -0.22, 1)), [[0, 0.014], [0.38, 0.014]], COR.fibra, 6) }
          }
        }
        // a derivação recebe a fase do nível de cima
        if (acima && g.dirs.length) for (const q of g.presas) { const de = acima.presas[Math.min(acima.presas.length - 1, q.i)], a = V.mais(de.pega(rumo(acima)), [0, 0, acima.z - z]), b = q.pega(g.dirs[0].d); fios.curva(eixo(z), b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.min(a[2], b[2]) + 0.15], a, 0.005, 0) }
        g.z = z; acima ??= g; fundo = z - (circ - 1) * 0.9; z = fundo - DESCE
      }
      n.niveis = niveis.map((x) => x.g)
    }

    if (p.trafo === 'sim') {
      // do lado contrário ao braço do beco
      const z = Math.max(4.2, fundo - 1.7), A = [n.x, n.y, z], y0 = noLado(z) + 0.06, r = V.vezes(dir, -1), loc = (x, y, zz) => [frente[0] * x + r[0] * y, frente[1] * x + r[1] * y, zz]
      grosso.caixa(A, frente, r, [-0.06, 0.06], [0, y0 + 0.02], [0.3, 0.38], COR.aco); grosso.caixa(A, frente, r, [-0.06, 0.06], [0, y0 + 0.02], [-0.25, -0.17], COR.aco)
      const buchas = p.trafoTipo === 'tri' ? [-0.28, 0, 0.28] : [0]
      if (p.trafoTipo === 'tri') { grosso.caixa(A, frente, r, [-0.42, 0.42], [y0, y0 + 0.42], [-0.35, 0.4], COR.trafo); grosso.caixa(A, frente, r, [-0.45, 0.45], [y0 - 0.02, y0 + 0.45], [0.4, 0.44], COR.trafo); for (let x = -0.38; x < 0.4; x += 0.095) fino.caixa(A, frente, r, [x, x + 0.03], [y0 + 0.42, y0 + 0.56], [-0.28, 0.3], COR.trafo) }
      else grosso.torno(A, loc(0, y0 + 0.24, -0.35), Z, [[0, 0], [0, 0.23], [0.72, 0.23], [0.73, 0.25], [0.77, 0.25], [0.8, 0]], COR.trafo, 14)
      for (const x of buchas) { grosso.torno(A, loc(x, y0 + 0.24, 0.43), Z, [[0, 0.03], [0.03, 0.055], [0.08, 0.03], [0.12, 0.05], [0.17, 0.025], [0.24, 0.01], [0.25, 0]], COR.porcelana, 6)
        const q = n.niveis?.[0]?.presas[buchas.length === 1 ? 0 : buchas.indexOf(x)] ?? n.niveis?.[0]?.presas[0]; if (q) { const a = V.mais(q.pega(rumo(n.niveis[0])), [0, 0, n.niveis[0].z - z]), b = loc(x, y0 + 0.24, 0.68); fios.curva(A, b, [b[0], b[1], (a[2] + b[2]) / 2 + 0.3], a, 0.004, 0) } }
      fundo = z + 0.45
    }

    if (comBT) {
      // armações: uma de cada lado do poste, na direção da rede. Com uma só e a rede passando, ela fica no lado.
      const { n: qtd, rol } = lerBT(p.bt), z = info.zBT = comMT || p.trafo === 'sim' ? Math.max(4.5, Math.min(fundo - 1.15, H - 1.9)) : H - 0.16, A = [n.x, n.y, z]
      const F = [{ d: frente }, { d: V.vezes(frente, -1) }, { d: dir }, { d: V.vezes(dir, -1) }], nus = Math.max(1, ...n.bt.map((x) => x.nus ?? 0)), R = Math.max(rol, ...trechos.filter((t) => t.bt && (t.A === n || t.B === n)).map((t) => fiosBT(t.v).nus))
      const usa = n.bt.map((x) => F.reduce((a, b) => (V.ponto(b.d, x.d) > V.ponto(a.d, x.d) + 1e-6 ? b : a))), passa = qtd === 1 && n.bt.length === 2 && usa.includes(F[0]) && usa.includes(F[1])
      if (passa) usa.fill(F[2])
      const com = new Set(usa); for (const x of F) if (com.size < Math.min(2, qtd)) com.add(x); if (qtd > 2) for (const x of F) if (com.size < qtd) com.add(x)
      for (const x of com) {
        const lado = [-x.d[1], x.d[0], 0], meia = (x === F[0] || x === F[1] ? naFrente : noLado)(z); x.fora = meia + 0.11
        grosso.caixa(A, x.d, lado, [meia, meia + 0.012], [-0.02, 0.02], [-(R - 1) * ROL - 0.09, 0.09], COR.aco)
        for (let k = 0; k < R; k++) {
          const c = -k * ROL; for (const h of [0.052, -0.052]) grosso.caixa(A, x.d, lado, [meia, meia + 0.14], [-0.016, 0.016], [c + h - 0.005, c + h + 0.005], COR.aco)
          grosso.torno(A, [x.d[0] * x.fora, x.d[1] * x.fora, c - 0.038], Z, [[0, 0], [0, 0.04], [0.022, 0.04], [0.038, 0.024], [0.054, 0.04], [0.076, 0.04], [0.076, 0]], COR.porcelana)
        }
        info.bt++
      }
      n.bt.forEach((x, i) => { x.preso = (k) => [A, [usa[i].d[0] * usa[i].fora, usa[i].d[1] * usa[i].fora, -(k ?? R - 1) * ROL]] })
      // rabicho ligando os dois lados, por fora do poste
      if (!passa && n.bt.length > 1) for (let i = 1; i < n.bt.length; i++) {
        const [a, b] = [n.bt[0], n.bt[i]], sai = (x) => V.mais(x.preso()[1], V.vezes(x.d, 0.42)), q = V.um(V.mais(V.mais(a.d, b.d), V.vezes(dir, 0.3)))
        fios.curva(A, sai(a), V.mais(V.vezes(q, 0.55 + noLado(z)), [0, 0, 0.16 - (R - 1) * ROL]), sai(b), 0.009, 2)
      }
    }

    if (p.ip) {
      const z = (info.zBT ?? H - 0.4) + (comMT ? 0.45 : -0.55), A = [n.x, n.y, z], r = V.vezes(dir, -1), y = noLado(z), loc = (x, zz) => [r[0] * x, r[1] * x, zz]
      grosso.torno(A, loc(y, 0), V.um(loc(1.1, 0.5)), [[0, 0.018], [1.2, 0.018]], COR.aco, 6); grosso.caixa(A, r, frente, [y + 1.05, y + 1.5], [-0.09, 0.09], [0.48, 0.57], COR.trafo); grosso.caixa(A, r, frente, [y + 1.12, y + 1.46], [-0.07, 0.07], [0.45, 0.48], COR.vidro)
    }
    if (p.estai) {
      // puxa para o lado contrário dos cabos
      const s = [...n.mt, ...n.bt].reduce((t, x) => V.menos(t, x.d), [0, 0, 0]), d = Math.hypot(...s) > 0.2 ? V.um(s) : dir, z = Math.max(4, H - 0.9), L = z * 0.6
      fios.linha([[[n.x, n.y, z], V.vezes(d, naFrente(z))], [[n.x + d[0] * L, n.y + d[1] * L, 0], [0, 0, 0]]], 0.006, 3)
    }
    faixas.set(p.id, { grosso: [i0, grosso.n - i0], fino: [j0, fino.n - j0] })
  }

  // os cabos, de poste a poste
  const cabos = []
  for (const t of trechos) {
    if (t.mt) {
      const nv = (n, x) => n.niveis.find((g) => g.dirs.includes(x)), ga = nv(t.A, t.mt[0]), gb = nv(t.B, t.mt[1]), ordem = (g, x, c) => { const l = direita(t.mt[0].d); return g.presas.filter((q) => q.c === c).map((q) => ({ q, k: V.ponto(q.pega(x.d), l) })).sort((a, b) => a.k - b.k).map((a) => a.q.pega(x.d)) }
      const circ = Math.min(...[ga, gb].map((g) => 1 + Math.max(...g.presas.map((q) => q.c))))
      for (let c = 0; c < circ; c++) {
        const a = ordem(ga, t.mt[0], c), b = ordem(gb, t.mt[1], c), nf = +(/^P([1-3])/.exec(String(t.v.ate.caboMT ?? '').toUpperCase().trim())?.[1] ?? Math.min(a.length, b.length)), e = (n, g) => [n.x, n.y, g.z - c * 0.9]
        const vez = (l, i) => l[nf === 1 ? (l.length - 1) >> 1 : Math.round((i * (l.length - 1)) / (nf - 1))]
        for (let i = 0; i < nf; i++) { fios.vao([e(t.A, ga), vez(a, i)], [e(t.B, gb), vez(b, i)], Math.min(t.comp * 0.025, t.comp ** 2 * 1.6e-4), 0.0055, 0); cabos.push({ de: t.v.de.num, ate: t.v.ate.num, rede: 'mt' }) }
      }
    }
    if (t.bt) {
      const { nus, raio } = fiosBT(t.v), bar = Math.min(t.comp * 0.03, t.comp ** 2 * 3e-4)
      if (nus) for (let k = 0; k < nus; k++) fios.vao(t.bt[0].preso(k), t.bt[1].preso(k), bar, 0.005, 0); else fios.vao(t.bt[0].preso(), t.bt[1].preso(), bar, raio, 1)
      for (let k = 0; k < Math.max(1, nus); k++) cabos.push({ de: t.v.de.num, ate: t.v.ate.num, rede: 'bt' })
    }
  }
  return { grosso, fino, fios, faixas, resumo, cabos, origem }
}
// AM035T = multiplexado (um feixe só); 4AN004 = quatro fios nus, um em cada roldana
export function fiosBT(v) { const c = String(v.ate.caboBT ?? '').toUpperCase().trim(), m = /^([2-5])A/.exec(c); return { nus: m ? +m[1] : 0, raio: /M$/.test(c) ? 0.011 : 0.016 } }

// ---------- parte da tela ----------
const LUZ = 'vec3(0.52,0.33,0.79)', VS = `precision highp float;
uniform mat4 uM;uniform float uK,uSombra;attribute vec3 aE,aD,aN;attribute vec4 aC;varying vec3 vC;
void main(){vec3 p=aE+aD*uK;if(uSombra>0.5){p.xy-=vec2(0.52,0.33)*max(p.z,0.0)*0.9;p.z=0.0;}
float l=0.7+0.4*max(dot(aN,${LUZ}),0.0)+0.06*aN.z;vC=aC.rgb*l;gl_Position=uM*vec4(p,1.0);}`
const FS = `precision highp float;uniform float uSombra,uSel;varying vec3 vC;
void main(){gl_FragColor=uSombra>0.5?vec4(0.0,0.0,0.0,0.3):vec4(mix(vC,vC*vec3(1.25,0.68,0.3)+vec3(0.12,0.05,0.0),uSel),1.0);}`
// a fita do cabo nunca fica mais fina que uMin pontos da tela
const VF = `precision highp float;
uniform mat4 uM;uniform float uK,uSombra,uPx,uMin;uniform vec2 uTela;attribute vec3 aE,aD,aT;attribute vec4 aX;varying vec4 vX;
void main(){vec3 p=aE+aD*uK,t=aT;if(uSombra>0.5){p.xy-=vec2(0.52,0.33)*max(p.z,0.0)*0.9;t.xy-=vec2(0.52,0.33)*t.z*0.9;p.z=0.0;t.z=0.0;}
vec4 a=uM*vec4(p,1.0),b=uM*vec4(p+t*0.2,1.0);vec2 d=(b.xy/b.w-a.xy/a.w)*uTela;d=length(d)>0.0001?normalize(d):vec2(1.0,0.0);
float r=max(aX.z*uPx/max(a.w,0.001),uMin*(uSombra>0.5?0.7:1.0))+0.5;a.xy+=vec2(-d.y,d.x)*aX.x*r*2.0/uTela*a.w;vX=vec4(aX.x,aX.y,aX.w,r);gl_Position=a;}`
const FF = `precision highp float;uniform float uSombra,uMin;varying vec4 vX;
void main(){if(uSombra>0.5){gl_FragColor=vec4(0.0,0.0,0.0,0.22);return;}
float luz=0.62+0.45*sqrt(max(0.0,1.0-vX.x*vX.x));vec3 c=vec3(0.74,0.76,0.78);
if(vX.z>2.5)c=vec3(0.62,0.65,0.68);else if(vX.z>1.5)c=vec3(0.13,0.13,0.14);
else if(vX.z>0.5){float f=fract(vX.y*2.2+vX.x*0.22);vec3 k=f<0.35?vec3(0.1,0.1,0.11):f<0.6?vec3(0.33,0.13,0.11):f<0.85?vec3(0.27,0.28,0.3):vec3(0.45,0.46,0.48);c=mix(vec3(0.17,0.15,0.15),k,clamp((vX.w-0.5-uMin*1.6)/(uMin*2.5),0.0,1.0));}
gl_FragColor=vec4(c*luz,clamp((1.0-abs(vX.x))*vX.w,0.0,1.0));}`

export function camada3D(aoErrar) {
  let mapa, gl, prog, buf, cena = null, sujo = true, sel = null, ultima = null, dados = { ps: [], fuso: null }
  const programa = (v, f, us, as) => {
    const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o) }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('3D: ' + gl.getProgramInfoLog(p))
    return { p, u: Object.fromEntries(us.map((n) => [n, gl.getUniformLocation(p, n)])), a: Object.fromEntries(as.map((n) => [n, gl.getAttribLocation(p, n)])) }
  }
  const preparar = () => { prog = { m: programa(VS, FS, ['uM', 'uK', 'uSombra', 'uSel'], ['aE', 'aD', 'aN', 'aC']), f: programa(VF, FF, ['uM', 'uK', 'uSombra', 'uPx', 'uMin', 'uTela'], ['aE', 'aD', 'aT', 'aX']) }; buf = { grosso: gl.createBuffer(), fino: gl.createBuffer(), fios: gl.createBuffer() }; sujo = true }
  const refazer = () => { prog = null; mapa?.triggerRepaint() }
  const enviar = () => {
    cena = montar(dados.ps, dados.fuso); sujo = false
    const por = (b, d) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW) }
    por(buf.grosso, cena.grosso.f.subarray(0, cena.grosso.n * 8)); por(buf.fino, cena.fino.f.subarray(0, cena.fino.n * 8)); const v = new Float32Array(cena.fios.v); cena.nFios = v.length / 13; cena.fios = null; por(buf.fios, v)
  }
  // matriz do mapa, com o zero trazido para o meio da obra: sem isso o desenho treme de perto
  const matriz = (m) => { const { x, y, porMetro: s } = cena.origem, r = new Float64Array(16); for (let i = 0; i < 4; i++) { r[i] = m[i] * s; r[4 + i] = -m[4 + i] * s; r[8 + i] = m[8 + i] * s; r[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i] } return r }
  const local = (lon, lat) => { const { x, y, porMetro } = cena.origem, m = merc(lon, lat); return [(m[0] - x) / porMetro, (y - m[1]) / porMetro] }
  const ligar = (a, l, passo) => { for (const [n, q, t, norma, pos] of l) { gl.enableVertexAttribArray(a[n]); gl.vertexAttribPointer(a[n], q, t, norma, passo, pos) } }, soltar = (a) => Object.values(a).forEach((i) => gl.disableVertexAttribArray(i))
  return {
    id: 'postes3d', type: 'custom', renderingMode: '3d', cena: () => cena,
    onAdd(m, g) { mapa = m; gl = g; prog = null; m.off('webglcontextrestored', refazer); m.on('webglcontextrestored', refazer) },
    onRemove() { mapa.off('webglcontextrestored', refazer); if (buf) Object.values(buf).forEach((b) => gl.deleteBuffer(b)); if (prog) Object.values(prog).forEach((x) => gl.deleteProgram(x.p)); prog = buf = null },
    dados(ps, fuso, marcado) { if (dados.ps !== ps || dados.fuso !== fuso) sujo = true; dados = { ps, fuso }; sel = marcado; mapa?.triggerRepaint() },
    // onde um ponto a "z" metros do chão aparece na tela, em pontos (o project do mapa conta a partir da altura que a câmera mira)
    pixel(lon, lat, z = 0) {
      if (!ultima || !cena?.origem) return null
      const c = mapa.getCanvas(), [X, Y] = local(lon, lat), v = [0, 1, 3].map((i) => ultima[i] * X + ultima[4 + i] * Y + ultima[8 + i] * z + ultima[12 + i])
      return v[2] > 0 ? { x: ((v[0] / v[2] + 1) / 2) * c.clientWidth, y: ((1 - v[1] / v[2]) / 2) * c.clientHeight } : null
    },
    // base e topo do poste: para o toque valer no poste inteiro
    naTela(id) { const r = cena?.resumo.get(id), p = dados.ps.find((q) => q.id === id), a = r && p && this.pixel(p.lon, p.lat), b = a && this.pixel(p.lon, p.lat, r.H); return b ? [a, b] : null },
    // o MapLibre desenha no céu o nome de quem ficou atrás da câmera; aqui dá para saber quem é
    atras({ lon, lat }) { if (!ultima || !cena?.origem) return false; const [X, Y] = local(lon, lat); return ultima[3] * X + ultima[7] * Y + ultima[15] <= 0 },
    render(g, args) {
      try {
        if (!dados.ps.length) return
        if (!prog) preparar(); if (sujo) enviar()
        const mm = args.defaultProjectionData?.mainMatrix ?? args.modelViewProjectionMatrix, D = matriz(mm), M = new Float32Array(D); ultima = D
        const c = mapa.getCanvas(), dpr = c.width / c.clientWidth, ct = mapa.getCenter(), mpp = (40075016.686 * Math.cos((ct.lat * Math.PI) / 180)) / (512 * 2 ** mapa.getZoom()), k = Math.min(2, Math.max(1, (3.6 * mpp) / 0.2)), wc = mapa.transform.cameraToCenterDistance
        gl.bindVertexArray?.(null); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL)
        const pecas = (qual, sombra) => {
          const { p, u, a } = prog.m; gl.useProgram(p); gl.uniformMatrix4fv(u.uM, false, M); gl.uniform1f(u.uK, k); gl.uniform1f(u.uSombra, sombra); gl.uniform1f(u.uSel, 0)
          gl.bindBuffer(gl.ARRAY_BUFFER, buf[qual]); ligar(a, [['aE', 3, gl.FLOAT, false, 0], ['aD', 3, gl.FLOAT, false, 12], ['aN', 3, gl.BYTE, true, 24], ['aC', 4, gl.UNSIGNED_BYTE, true, 28]], 32)
          const n = cena[qual].n, f = !sombra && cena.faixas.get(sel)?.[qual]
          if (!f) gl.drawArrays(gl.TRIANGLES, 0, n); else { if (f[0]) gl.drawArrays(gl.TRIANGLES, 0, f[0]); if (n - f[0] - f[1]) gl.drawArrays(gl.TRIANGLES, f[0] + f[1], n - f[0] - f[1]); gl.uniform1f(u.uSel, 1); gl.drawArrays(gl.TRIANGLES, ...f) }
          soltar(a)
        }
        const cabos = (sombra) => {
          const { p, u, a } = prog.f; gl.useProgram(p); gl.uniformMatrix4fv(u.uM, false, M); gl.uniform1f(u.uK, k); gl.uniform1f(u.uSombra, sombra); gl.uniform1f(u.uPx, (wc / mpp) * dpr); gl.uniform1f(u.uMin, 0.6 * dpr); gl.uniform2f(u.uTela, c.width, c.height)
          gl.bindBuffer(gl.ARRAY_BUFFER, buf.fios); ligar(a, [['aE', 3, gl.FLOAT, false, 0], ['aD', 3, gl.FLOAT, false, 12], ['aT', 3, gl.FLOAT, false, 24], ['aX', 4, gl.FLOAT, false, 36]], 52)
          gl.drawArrays(gl.TRIANGLES, 0, cena.nFios); soltar(a)
        }
        // sombra no chão: o estêncil deixa cada ponto escurecer uma vez só
        gl.depthMask(false); gl.disable(gl.DEPTH_TEST); gl.enable(gl.STENCIL_TEST); gl.stencilMask(255); gl.clearStencil(0); gl.clear(gl.STENCIL_BUFFER_BIT); gl.stencilFunc(gl.EQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR)
        pecas('grosso', 1); cabos(1)
        gl.clear(gl.STENCIL_BUFFER_BIT); gl.disable(gl.STENCIL_TEST); gl.enable(gl.DEPTH_TEST); gl.depthMask(true)
        pecas('grosso', 0); if (mpp < 0.06) pecas('fino', 0); cabos(0)
      } catch (e) { aoErrar?.(e); dados = { ps: [], fuso: null } } // o mapa continua funcionando sem os postes em pé
    },
  }
}
