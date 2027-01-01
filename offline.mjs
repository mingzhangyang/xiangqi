// Produce a self-contained copy. Everything including the engine runs locally.
import { readFileSync as read, writeFileSync } from 'node:fs'
const asset = (file) => read('dist/' + file)
let html = asset('index.html').toString().replace('<html ', '<html data-offline ')
const file = (ext) => html.match(new RegExp('"(\\/assets\\/index-[\\w-]+\\.' + ext + ')"'))[1]
let js = asset(file('js')).toString(),
  css = asset(file('css')).toString()
const worker = js.match(/\/assets\/worker-[\w-]+\.js/)[0]
const toData = (file, type) => 'data:' + type + ';base64,' + asset(file).toString('base64')
js = js.replaceAll(worker, toData(worker, 'text/javascript'))
html = html
  .replace(/<link rel="preload".*?>/g, '')
  .replace(/<script type="module".*?<\/script>/, '')
  .replace(/<link rel="stylesheet".*?>/, '')
for (const [file, type] of Object.entries({
  'mark.svg': 'image/svg+xml',
  'night.webp': 'image/webp',
  'pines.webp': 'image/webp',
  'maple.webp': 'image/webp',
  'skiff.webp': 'image/webp',
  'heroes.webp': 'image/webp',
  'river.webp': 'image/webp',
  'brush.ttf': 'font/ttf',
})) {
  const url = toData(file, type)
  css = css.replaceAll('/' + file, url)
  js = js.replaceAll('/' + file, url)
  html = html.replaceAll('/' + file, url)
}
const notices = [
  'public/OFL.txt',
  ...['react', 'react-dom', 'scheduler', 'qrcode.react', 'lucide-react'].map(
    (p) => 'node_modules/' + p + '/LICENSE',
  ),
]
  .map((name) => read(name, 'utf8'))
  .join('\n')
html = html
  .replace('</head>', () => '<style>' + css + '</style></head>')
  .replace(
    '</body>',
    () => '<script type="module">' + js.replaceAll('</script', '<\\/script') + '</script></body>',
  )
writeFileSync('dist/Yijing.html', html + '\n<!--\n' + notices + '\n-->')
