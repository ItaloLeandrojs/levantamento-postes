import { vaos, redeDoVao } from './core.js'
import { camada3D } from './rede3d.js'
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

const RAIO = ['case', ['get', 'sel'], 11, 7.5]
const ponto = (p, properties) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })
const juntar = (features) => ({ type: 'FeatureCollection', features })
function camadas(ps, fuso, marcado) {
  const V = vaos(ps, fuso)
  return {
    rede: juntar(V.map((v) => ({ type: 'Feature', properties: { mt: redeDoVao(v).mt, sug: v.ate.deOk === false }, geometry: { type: 'LineString', coordinates: [[v.de.lon, v.de.lat], [v.ate.lon, v.ate.lat]] } }))),
    vaos: juntar(V.map((v) => ponto({ lat: (v.de.lat + v.ate.lat) / 2, lon: (v.de.lon + v.ate.lon) / 2 }, { k: v.ate.id, img: `v|${v.trena ? `${String(v.trena).replace('.', ',')} m` : `~${v.gps.toFixed(0)} m`}` }))),
    postes: juntar(ps.map((p) => ponto(p, { k: p.id, img: `n|${p.num}`, novo: p.situacao === 'novo', sel: p.id === marcado }))),
  }
}

// aoTocar(id do poste ou null), aoSatelite(true = foto apareceu, false = sem internet)
export async function criarMapa(div, { pontos, fuso, aoTocar, aoSatelite }) {
  const gl = await carregar(), geo = (data) => ({ type: 'geojson', data, promoteId: 'k' }), visivel = { 'icon-opacity': ['case', ['boolean', ['feature-state', 'atras'], false], 0, 1] }, cor = ['case', ['get', 'mt'], '#d23b2f', '#3f8f2a'], laranja = '#e8792b'
  let ps = pontos, marcado = null, eu = null, alca = null
  const caixa = () => { const b = new gl.LngLatBounds(); ps.forEach((p) => b.extend([p.lon, p.lat])); return b }, folga = { padding: 56, maxZoom: 19 }, d0 = camadas(ps, fuso, null)
  const mapa = new gl.Map({
    container: div, bounds: caixa(), fitBoundsOptions: folga, maxZoom: 21, maxPitch: 78, fadeDuration: 0, canvasContextAttributes: { antialias: devicePixelRatio < 2 }, attributionControl: false,
    locale: { 'Map.Title': 'Mapa dos postes', 'Marker.Title': 'Marca no mapa' },
    style: {
      version: 8,
      sky: { 'sky-color': '#7fb2e5', 'horizon-color': '#e8f1f8', 'fog-color': '#e8f1f8', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85 },
      sources: { sat: FOTO, rede: geo(d0.rede), vaos: geo(d0.vaos), postes: geo(d0.postes) },
      layers: [
        { id: 'fundo', type: 'background', paint: { 'background-color': '#fff' } },
        { id: 'sat', type: 'raster', source: 'sat' },
        { id: 'halo', type: 'line', source: 'rede', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7 } },
        { id: 'rede', type: 'line', source: 'rede', filter: ['!', ['get', 'sug']], layout: { 'line-cap': 'round' }, paint: { 'line-color': cor, 'line-width': 3.5 } },
        { id: 'sugerida', type: 'line', source: 'rede', filter: ['get', 'sug'], paint: { 'line-color': cor, 'line-width': 3.5, 'line-dasharray': [2, 1.6] } },
        { id: 'postes', type: 'circle', source: 'postes', paint: { 'circle-radius': RAIO, 'circle-color': ['case', ['get', 'sel'], laranja, ['get', 'novo'], '#fff', '#17181a'], 'circle-stroke-width': 2.5, 'circle-stroke-color': ['case', ['get', 'sel'], '#17181a', ['get', 'novo'], '#17181a', '#fff'] } },
        { id: 'vaos', type: 'symbol', source: 'vaos', layout: { 'icon-image': ['get', 'img'], 'icon-padding': 0, 'icon-offset': [0, 13] }, paint: visivel },
        { id: 'nomes', type: 'symbol', source: 'postes', layout: { 'icon-image': ['get', 'img'], 'icon-anchor': 'left', 'icon-offset': [9, -13], 'icon-padding': 0, 'icon-allow-overlap': true }, paint: visivel },
      ],
    },
  })
  div.mapa = mapa // para os testes
  const em3d = camada3D((e) => console.warn(e)); let alto = false
  div.em3d = em3d
  mapa.on('styleimagemissing', (e) => { if (/^[nv]\|/.test(e.id) && !mapa.hasImage(e.id)) mapa.addImage(e.id, ...letreiro(e.id)) })
  mapa.on('error', (e) => { if (e.sourceId === 'sat' || e.tile) aoSatelite(false); else console.warn(e.error) })
  mapa.on('sourcedata', (e) => { if (e.sourceId === 'sat' && e.tile?.state === 'loaded') aoSatelite(true) })
  mapa.on('click', (e) => {
    if (alca) return
    // em 3D vale tocar em qualquer altura do poste
    const perto = ps.map((p) => { const q = mapa.project([p.lon, p.lat]), [a, b] = (alto && em3d.naTela(p.id)) || [q, q], dx = b.x - a.x, dy = b.y - a.y, t = Math.min(1, Math.max(0, ((e.point.x - a.x) * dx + (e.point.y - a.y) * dy) / (dx * dx + dy * dy || 1))); return { id: p.id, d: Math.hypot(a.x + dx * t - e.point.x, a.y + dy * t - e.point.y) } }).sort((a, b) => a.d - b.d)[0]
    aoTocar(perto?.d <= 30 ? perto.id : null)
  })
  // a internet voltou: refaz a camada. Só recarregar os quadros que falharam quebra o MapLibre 5.24.
  const voltou = () => { if (!mapa.getSource('sat')) return; mapa.removeLayer('sat'); mapa.removeSource('sat'); mapa.addSource('sat', FOTO); mapa.addLayer({ id: 'sat', type: 'raster', source: 'sat' }, 'halo') }
  addEventListener('online', voltou)
  // o celular tirou a placa de vídeo do app e devolveu: o MapLibre refaz o mapa sem a camada dos postes
  mapa.on('style.load', () => { escondidos.clear(); if (alto && !mapa.getLayer(em3d.id)) mapa.addLayer(em3d, 'vaos') })
  const escondidos = new Set(), esconder = () => {
    const ver = (source, id, p) => { const k = `${source} ${id}`, a = alto && em3d.atras(p); if (a !== escondidos.has(k)) { mapa.setFeatureState({ source, id }, { atras: a }); escondidos[a ? 'add' : 'delete'](k) } }, por = new Map(ps.map((p) => [p.id, p]))
    for (const p of ps) { ver('postes', p.id, p); const o = por.get(p.de); if (o) ver('vaos', p.id, { lat: (p.lat + o.lat) / 2, lon: (p.lon + o.lon) / 2 }) }
  }
  // a bolinha azul é HTML: em 3D precisa ser colada no chão
  const colar = () => { if (!eu) return; const l = eu.getLngLat(), a = alto && em3d.pixel(l.lng, l.lat), b = a && mapa.project(l), d = b ? [a.x - b.x, a.y - b.y] : [0, 0], o = eu.getOffset(); if (Math.hypot(o.x - d[0], o.y - d[1]) > 0.5) eu.setOffset(d) }
  mapa.on('render', () => { if (alto || escondidos.size) esconder(); colar() })
  // em 3D a câmera mira a altura das estruturas, não o pé do poste; para arrastar no chão ela volta para o chão
  const mirar = (z) => { mapa.setCenterClampedToGround(!z); mapa.setCenterElevation(z) }
  const pintar = () => { const d = camadas(ps, fuso, marcado); for (const k in d) mapa.getSource(k)?.setData(d[k]); em3d.dados(ps, fuso, marcado) }
  const marca = (classe, extra) => { const el = document.createElement('div'); el.className = classe; return new gl.Marker({ element: el, ...extra }) }
  await new Promise((ok) => (mapa.isStyleLoaded() ? ok() : mapa.once('style.load', ok)))
  return {
    temArrasto: true,
    dados(novos, id) { ps = novos; marcado = id; pintar() },
    verTudo() { mapa.fitBounds(caixa(), { ...folga, duration: 500 }) },
    // o cartão cobre a parte de baixo: sobe o poste escolhido se ele ficou escondido
    mostrar(p, coberto = 0) { const q = mapa.project([p.lon, p.lat]), h = div.clientHeight - coberto, w = div.clientWidth; if (q.x < 24 || q.x > w - 24 || q.y < 24 || q.y > h - 30) mapa.easeTo({ center: [p.lon, p.lat], offset: [0, -coberto / 2], duration: 400 }) },
    // em 3D os cabos vão pelo ar; no chão fica só o traço fino com a cor da rede, e dá para chegar bem perto
    tresD(liga) {
      alto = liga; if (liga && !mapa.getLayer(em3d.id)) { em3d.dados(ps, fuso, marcado); mapa.addLayer(em3d, 'vaos') } else if (!liga && mapa.getLayer(em3d.id)) mapa.removeLayer(em3d.id)
      mapa.setLayoutProperty('halo', 'visibility', liga ? 'none' : 'visible'); for (const k of ['rede', 'sugerida']) { mapa.setPaintProperty(k, 'line-width', liga ? 2 : 3.5); mapa.setPaintProperty(k, 'line-opacity', liga ? 0.6 : 1) }
      mapa.setPaintProperty('postes', 'circle-pitch-alignment', liga ? 'map' : 'viewport'); mapa.setPaintProperty('postes', 'circle-radius', liga ? ['case', ['get', 'sel'], 11, 5] : RAIO)
      mapa.setPaintProperty('fundo', 'background-color', liga ? '#e8f1f8' : '#fff'); mirar(liga && !alca ? 6 : 0)
      mapa.setMaxZoom(liga ? 23.5 : 21); const p = ps.find((x) => x.id === marcado), z = mapa.getZoom()
      mapa.easeTo({ pitch: liga ? 60 : 0, ...(liga && { zoom: Math.max(z, p ? 20.5 : 18.5), ...(p && { center: [p.lon, p.lat] }) }), ...(!liga && { bearing: 0 }), duration: 600 })
    },
    euAqui({ lat, lon }, ir) { eu ??= marca('eu').setLngLat([lon, lat]).addTo(mapa); eu.setLngLat([lon, lat]); if (ir) mapa.easeTo({ center: [lon, lat], zoom: Math.max(mapa.getZoom(), 17), duration: 500 }) },
    arrastar(p, ao) {
      mirar(0)
      alca = marca('alca', { draggable: true }).setLngLat([p.lon, p.lat]).addTo(mapa)
      alca.on('drag', () => { const { lat, lng } = alca.getLngLat(); ao({ lat, lon: lng }) })
      if (mapa.getZoom() < 18.5) mapa.easeTo({ center: [p.lon, p.lat], zoom: 18.5, duration: 400 })
    },
    soltar() { if (alca && alto) mirar(6); alca?.remove(); alca = null },
    fechar() { removeEventListener('online', voltou); mapa.remove() },
  }
}
