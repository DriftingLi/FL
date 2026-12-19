import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Run with Node 22.18+ when the sister portal checkout changes.
const root = fileURLToPath(new URL('../', import.meta.url))
const portal = resolve(root, process.argv[2] || '../../portal')
const { categories } = JSON.parse(await readFile(resolve(portal, 'config/product-taxonomy.json'), 'utf8'))
const names = Object.fromEntries(categories.map(({ key, name, en, ru }) => [key, { zh: name, en, ru }]))
await writeFile(resolve(root, 'src/components/admin/previewCatalog.json'), JSON.stringify({ names }, null, 2) + '\n')
