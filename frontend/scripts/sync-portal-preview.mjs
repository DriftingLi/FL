import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Run with Node 22.18+ when the sister portal checkout changes.
const root = fileURLToPath(new URL('../', import.meta.url))
const portal = resolve(root, process.argv[2] || '../../portal')
const { solutionTile } = await import(pathToFileURL(resolve(portal, 'config/solutionTiles.ts')).href)
const { categories } = JSON.parse(await readFile(resolve(portal, 'config/product-taxonomy.json'), 'utf8'))
const names = Object.fromEntries(categories.map(({ key, name, en, ru }) => [key, { zh: name, en, ru }]))
const target = resolve(root, 'public/images/solutions')
await mkdir(target, { recursive: true })
const tiles = {}
for (const id of ['roads','warehousing','construction','ports','mining','agriculture','manufacturing','parts']) {
  const tile = solutionTile([id])
  if (!tile || tile.categories.some(key => !names[key])) throw Error(id)
  tiles[id] = tile
  await copyFile(resolve(portal, 'public', tile.cover.slice(1)), resolve(target, id + '.webp'))
}
await writeFile(resolve(root, 'src/components/admin/previewCatalog.json'), JSON.stringify({ tiles, names }, null, 2) + '\n')
const credits = await readFile(resolve(portal,'config/solution-images.md'),'utf8')
await writeFile(resolve(target,'credits.md'), credits.split('## 客户案例')[0].trim()+'\n')
