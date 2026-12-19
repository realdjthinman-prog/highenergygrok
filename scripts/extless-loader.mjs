import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent(`
  import { existsSync } from 'node:fs'
  import { fileURLToPath } from 'node:url'
  export async function resolve(specifier, context, next) {
    try { return await next(specifier, context) } catch (e) {
      if (specifier.startsWith('.') && !/\\.[a-z]+$/.test(specifier)) return next(specifier + '.js', context)
      throw e
    }
  }
`))
