import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'

const SIGN_LANGUAGE_BUILD_DIR = path.resolve(__dirname, 'signlanguage-app', 'client', 'build')
const SIGN_LANGUAGE_DIST_DIR = path.resolve(__dirname, 'dist', 'signtranslator')
const SIGN_LANGUAGE_URL_PREFIX = '/signtranslator'

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.glb': 'model/gltf-binary',
  '.txt': 'text/plain; charset=utf-8',
}

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return

  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true })
  }

  const entries = fs.readdirSync(src, { withFileTypes: true })

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name)
    const destPath = path.join(dest, entry.name)

    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue
      copyRecursive(srcPath, destPath)
    } else if (!entry.name.endsWith('.map')) {
      fs.copyFileSync(srcPath, destPath)
    }
  }
}

function resolveSignLanguageRoot() {
  if (fs.existsSync(path.join(SIGN_LANGUAGE_BUILD_DIR, 'index.html'))) {
    return SIGN_LANGUAGE_BUILD_DIR
  }
  if (fs.existsSync(path.join(SIGN_LANGUAGE_DIST_DIR, 'index.html'))) {
    return SIGN_LANGUAGE_DIST_DIR
  }
  return null
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase()
  res.statusCode = 200
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream')
  res.setHeader('Cache-Control', 'no-cache')
  fs.createReadStream(filePath).pipe(res)
}

function serveSignLanguageApp(req, res, next) {
  const rawUrl = req.url || ''
  const urlPath = decodeURIComponent(rawUrl.split('?')[0])

  if (urlPath !== SIGN_LANGUAGE_URL_PREFIX && !urlPath.startsWith(`${SIGN_LANGUAGE_URL_PREFIX}/`)) {
    next()
    return
  }

  const root = resolveSignLanguageRoot()
  if (!root) {
    res.statusCode = 503
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.end('Sign Language app build is missing. Run npm run build:signlanguage.')
    return
  }

  let relativePath = urlPath.slice(SIGN_LANGUAGE_URL_PREFIX.length) || '/'
  if (relativePath === '/' || relativePath === '') {
    relativePath = '/index.html'
  }

  const filePath = path.normalize(path.join(root, relativePath))
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`
  if (filePath !== root && !filePath.startsWith(rootWithSep)) {
    res.statusCode = 400
    res.end('Invalid Sign Language path')
    return
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    sendFile(res, filePath)
    return
  }

  // Hash routing lives in index.html; unknown extensionless paths still load the app.
  if (!path.extname(relativePath)) {
    sendFile(res, path.join(root, 'index.html'))
    return
  }

  res.statusCode = 404
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.end('Sign Language asset not found')
}

// The Sign Language app is developed separately. Serve and copy only its production
// build so its source code, node_modules, and source maps never enter the main deploy.
function signLanguageAppPlugin() {
  return {
    name: 'sign-language-app',
    configureServer(server) {
      server.middlewares.use(serveSignLanguageApp)
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveSignLanguageApp)
    },
    writeBundle() {
      if (fs.existsSync(SIGN_LANGUAGE_BUILD_DIR)) {
        copyRecursive(SIGN_LANGUAGE_BUILD_DIR, SIGN_LANGUAGE_DIST_DIR)
        console.log('✓ Copied Sign Language production build to dist')
      } else {
        console.warn('⚠ Sign Language production build missing; /signtranslator will not be deployed')
      }
    },
  }
}

export default defineConfig({
  plugins: [signLanguageAppPlugin(), react()],
  server: {
    port: 8000,
    host: '0.0.0.0', // Listen on all network interfaces (IPv4 and IPv6)
    strictPort: true,
    open: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false,
      }
    },
    // Configure middleware to handle redirect and CSP headers
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        // Don't interfere with API routes - let proxy handle them
        if (req.url.startsWith('/api/')) {
          next()
          return
        }

        // Leave the separately built Sign Language app to its own static files.
        if (req.url.startsWith('/signtranslator')) {
          next()
          return
        }

        // IMPORTANT: For React Router SPA to work with direct navigation (window.location.href),
        // serve index-react.html for all React Router routes that don't match static files
        // This ensures /home and other app routes load the React app instead of 404
        const urlPath = req.url.split('?')[0] // Remove query params
        const isStaticFile = urlPath.includes('.') && !urlPath.endsWith('/')
        const isReactRoute = (urlPath === '/home' ||
                              urlPath === '/signin' ||
                              urlPath === '/login' ||
                              urlPath === '/' ||
                              (!isStaticFile &&
                               !urlPath.startsWith('/sign-language') &&
                               urlPath !== '/index.html'))

        if (isReactRoute && urlPath !== '/index.html') {
          // For React Router routes, let Vite handle it naturally
          // Vite's dev server should serve index-react.html for SPA routes
          // We just need to ensure we don't block it
        }

        // Remove or relax CSP headers for development
        // Allow unsafe-eval for bundled code and third-party libraries
        if (req.url.includes('.html') || req.url === '/') {
          res.setHeader(
            'Content-Security-Policy',
            "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://kit.fontawesome.com https://cdn.lordicon.com https://cdnjs.cloudflare.com https://accounts.google.com; object-src 'none'; base-uri 'self';"
          )
        }

        next()
      })
    }
  },
  publicDir: 'public',
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        main: './index.html'
      }
    },
    // Copy static assets to dist
    copyPublicDir: true,
    // Ensure proper handling of static files
    assetsDir: 'assets',
    // Increase chunk size warning limit
    chunkSizeWarningLimit: 1000
  }
})
