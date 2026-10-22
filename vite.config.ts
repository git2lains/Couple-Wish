import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

/**
 * The Content-Security-Policy lives in `index.html` and therefore applies to
 * the production bundle (which is what the APK and the deployed site ship).
 *
 * The Vite dev server injects an INLINE react-refresh preamble into
 * `index.html`. A `script-src 'self'` policy would block that inline script
 * and the dev server would not start at all, so the policy is removed while
 * serving. The development server is a local, developer-only environment.
 */
function devCspOverride(): Plugin {
  return {
    name: 'couple-wish-dev-csp-override',
    apply: 'serve',
    transformIndexHtml: {
      order: 'pre',
      handler(html: string) {
        return html.replace(
          /[ \t]*<meta http-equiv="Content-Security-Policy"[^>]*>\r?\n?/i,
          ''
        );
      },
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [devCspOverride(), react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
