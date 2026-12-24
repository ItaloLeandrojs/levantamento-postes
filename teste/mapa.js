import { vaos, redeDoVao, alturaPoste, deslocar } from './core.js'
// Mapa que gira e inclina (MapLibre, guardado no app). O satélite é só o fundo: sem internet, a rede aparece no branco.

// Para trocar a fonte do satélite, mude só aqui. blankTile=false: onde não há foto vem erro em vez de um quadro cinza.
const SATELITE = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`
export const CREDITO = 'Satélite: Esri, Vantor, Earthstar Geographics e GIS User Community. Mapa: MapLibre.', FOTO = { type: 'raster', tiles: ['sat://{z}/{x}/{y}'], tileSize: 256, maxzoom: 18 }

// O erro de "não há foto neste zoom" chega ao navegador igual ao de "sem internet". Por isso o app mesmo tenta os zooms
// anteriores e recorta o pedaço certo; só quando nenhum responde é que falta internet.
const guardadas = new Map()
function foto(z, x, y) {
  const k = `${z}/${x}/${y}`
  if (!guardadas.has(k)) {
    if (guardadas.size > 60) guardadas.delete(guardadas.keys().next().value)
    const p = fetch(SATELITE(z, x, y), { signal: AbortSignal.timeout(20000) }).then((r) => { if (!r.ok) throw new Error('sem foto'); return r.blob() }).then((b) => createImageBitmap(b))
    guardadas.set(k, p); p.catch(() => guardadas.delete(k))
  }
  return guardadas.get(k)
}
async function quadro(z, x, y) {
  for (let d = 0; d <= 4 && z - d >= 0; d++) {
    let im; try { im = await foto(z - d, x >> d, y >> d) } catch { continue }
    const c = document.createElement('canvas'), l = im.width >> d, m = 2 ** d - 1; c.width = c.height = 256
    c.getContext('2d').drawImage(im, (x & m) * l, (y & m) * l, l, l, 0, 0, 256, 256); return createImageBitmap(c)
  }
  throw new Error('sem internet')
}

let lib
const carregar = () => (lib ??= new Promise((ok, erro) => {
  const c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'maplibre-gl.css'
  const s = document.createElement('script'); s.src = 'maplibre-gl.js'; s.onload = () => { window.maplibregl.addProtocol('sat', async (r) => ({ data: await quadro(...r.url.slice(6).split('/').map(Number)) })); ok(window.maplibregl) }; s.onerror = () => { lib = null; erro(new Error('mapa')) }
  document.head.append(c, s)
}))

// texto com contorno branco, desenhado como imagem: não depende de fonte baixada da internet
function letreiro(id) {
  const nome = id.startsWith('n|'), t = id.slice(2), k = 2, c = document.createElement('canvas'), x = c.getContext('2d'), fonte = `${nome ? 800 : 600} ${(nome ? 17 : 14) * k}px Roboto,"Segoe UI",sans-serif`
  x.font = fonte; c.width = Math.ceil(x.measureText(t).width) + 8 * k; c.height = 24 * k
  x.font = fonte; x.textBaseline = 'middle'; x.lineJoin = 'round'; x.lineWidth = 4.5 * k; x.strokeStyle = '#fff'; x.fillStyle = '#17181a'
  x.strokeText(t, 4 * k, c.height / 2); x.fillText(t, 4 * k, c.height / 2)
  return [x.getImageData(0, 0, c.width, c.height), { pixelRatio: k }]
}

const ponto = (p, properties) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })
const juntar = (features) => ({ type: 'FeatureCollection', features })
function camadas(ps, fuso, marcado) {
  const V = vaos(ps, fuso)
  return {
    rede: juntar(V.map((v) => ({ type: 'Feature', properties: { mt: redeDoVao(v).mt, sug: v.ate.deOk === false }, geometry: { type: 'LineString', coordinates: [[v.de.lon, v.de.lat], [v.ate.lon, v.ate.lat]] } }))),
    vaos: juntar(V.map((v) => ponto({ lat: (v.de.lat + v.ate.lat) / 2, lon: (v.de.lon + v.ate.lon) / 2 }, { img: `v|${v.trena ? `${String(v.trena).replace('.', ',')} m` : `~${v.gps.toFixed(0)} m`}` }))),
    postes: juntar(ps.map((p) => ponto(p, { img: `n|${p.num}`, novo: p.situacao === 'novo', sel: p.id === marcado }))),
    // 1,6 m de lado: mais grosso que o poste de verdade, para dar para ver
    torres: juntar(ps.map((p) => { const q = [45, 135, 225, 315, 45].map((r) => { const d = deslocar(p.lat, p.lon, 1.13, r); return [d.lon, d.lat] }); return { type: 'Feature', properties: { h: alturaPoste(p), sel: p.id === marcado }, geometry: { type: 'Polygon', coordinates: [q] } } })),
  }
}

// aoTocar(id do poste ou null), aoSatelite(true = foto apareceu, false = sem internet)
export async function criarMapa(div, { pontos, fuso, aoTocar, aoSatelite }) {
  const gl = await carregar(), geo = (data) => ({ type: 'geojson', data }), cor = ['case', ['get', 'mt'], '#d23b2f', '#3f8f2a'], laranja = '#e8792b'
  let ps = pontos, marcado = null, eu = null, alca = null
  const caixa = () => { const b = new gl.LngLatBounds(); ps.forEach((p) => b.extend([p.lon, p.lat])); return b }, folga = { padding: 56, maxZoom: 19 }, d0 = camadas(ps, fuso, null)
  const mapa = new gl.Map({
    container: div, bounds: caixa(), fitBoundsOptions: folga, maxZoom: 21, maxPitch: 70, fadeDuration: 0, attributionControl: false,
    locale: { 'Map.Title': 'Mapa dos postes', 'Marker.Title': 'Marca no mapa' },
    style: {
      version: 8,
      sources: { sat: FOTO, rede: geo(d0.rede), vaos: geo(d0.vaos), postes: geo(d0.postes), torres: geo(d0.torres) },
      layers: [
        { id: 'fundo', type: 'background', paint: { 'background-color': '#fff' } },
        { id: 'sat', type: 'raster', source: 'sat' },
        { id: 'halo', type: 'line', source: 'rede', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7 } },
        { id: 'rede', type: 'line', source: 'rede', filter: ['!', ['get', 'sug']], layout: { 'line-cap': 'round' }, paint: { 'line-color': cor, 'line-width': 3.5 } },
        { id: 'sugerida', type: 'line', source: 'rede', filter: ['get', 'sug'], paint: { 'line-color': cor, 'line-width': 3.5, 'line-dasharray': [2, 1.6] } },
        { id: 'postes', type: 'circle', source: 'postes', paint: { 'circle-radius': ['case', ['get', 'sel'], 11, 7.5], 'circle-color': ['case', ['get', 'sel'], laranja, ['get', 'novo'], '#fff', '#17181a'], 'circle-stroke-width': 2.5, 'circle-stroke-color': ['case', ['get', 'sel'], '#17181a', ['get', 'novo'], '#17181a', '#fff'] } },
        { id: 'torres', type: 'fill-extrusion', source: 'torres', layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['case', ['get', 'sel'], laranja, '#d9d6cf'], 'fill-extrusion-height': ['get', 'h'] } },
        { id: 'vaos', type: 'symbol', source: 'vaos', layout: { 'icon-image': ['get', 'img'], 'icon-padding': 0, 'icon-offset': [0, 13] } },
        { id: 'nomes', type: 'symbol', source: 'postes', layout: { 'icon-image': ['get', 'img'], 'icon-anchor': 'left', 'icon-offset': [9, -13], 'icon-padding': 0, 'icon-allow-overlap': true } },
      ],
    },
  })
  div.mapa = mapa // para os testes
  mapa.on('styleimagemissing', (e) => { if (/^[nv]\|/.test(e.id) && !mapa.hasImage(e.id)) mapa.addImage(e.id, ...letreiro(e.id)) })
  mapa.on('error', (e) => { if (e.sourceId === 'sat' || e.tile) aoSatelite(false); else console.warn(e.error) })
  mapa.on('sourcedata', (e) => { if (e.sourceId === 'sat' && e.tile?.state === 'loaded') aoSatelite(true) })
  mapa.on('click', (e) => {
    if (alca) return
    const perto = ps.map((p) => { const q = mapa.project([p.lon, p.lat]); return { id: p.id, d: Math.hypot(q.x - e.point.x, q.y - e.point.y) } }).sort((a, b) => a.d - b.d)[0]
    aoTocar(perto?.d <= 30 ? perto.id : null)
  })
  // a internet voltou: refaz a camada. Só recarregar os quadros que falharam quebra o MapLibre 5.24.
  const voltou = () => { if (!mapa.getSource('sat')) return; mapa.removeLayer('sat'); mapa.removeSource('sat'); mapa.addSource('sat', FOTO); mapa.addLayer({ id: 'sat', type: 'raster', source: 'sat' }, 'halo') }
  addEventListener('online', voltou)
  const pintar = () => { const d = camadas(ps, fuso, marcado); for (const k in d) mapa.getSource(k)?.setData(d[k]) }
  const marca = (classe, extra) => { const el = document.createElement('div'); el.className = classe; return new gl.Marker({ element: el, ...extra }) }
  await new Promise((ok) => (mapa.isStyleLoaded() ? ok() : mapa.once('style.load', ok)))
  return {
    temArrasto: true,
    dados(novos, id) { ps = novos; marcado = id; pintar() },
    verTudo() { mapa.fitBounds(caixa(), { ...folga, duration: 500 }) },
    // o cartão cobre a parte de baixo: sobe o poste escolhido se ele ficou escondido
    mostrar(p, coberto = 0) { const q = mapa.project([p.lon, p.lat]), h = div.clientHeight - coberto, w = div.clientWidth; if (q.x < 24 || q.x > w - 24 || q.y < 24 || q.y > h - 30) mapa.easeTo({ center: [p.lon, p.lat], offset: [0, -coberto / 2], duration: 400 }) },
    tresD(liga) { mapa.setLayoutProperty('torres', 'visibility', liga ? 'visible' : 'none'); mapa.easeTo({ pitch: liga ? 60 : 0, ...(!liga && { bearing: 0 }), duration: 600 }) },
    euAqui({ lat, lon }, ir) { eu ??= marca('eu').setLngLat([lon, lat]).addTo(mapa); eu.setLngLat([lon, lat]); if (ir) mapa.easeTo({ center: [lon, lat], zoom: Math.max(mapa.getZoom(), 17), duration: 500 }) },
    arrastar(p, ao) {
      alca = marca('alca', { draggable: true }).setLngLat([p.lon, p.lat]).addTo(mapa)
      alca.on('drag', () => { const { lat, lng } = alca.getLngLat(); ao({ lat, lon: lng }) })
      if (mapa.getZoom() < 18.5) mapa.easeTo({ center: [p.lon, p.lat], zoom: 18.5, duration: 400 })
    },
    soltar() { alca?.remove(); alca = null },
    fechar() { removeEventListener('online', voltou); mapa.remove() },
  }
}
