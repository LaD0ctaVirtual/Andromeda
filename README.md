# Panel de administración con Netlify Blobs

Panel con usuario y contraseña que lee los archivos de una carpeta **template**
(html, css, js, json, txt, svg, xml e imágenes jpg/png/webp/gif/avif) y genera formularios para editar su contenido.
Los archivos viven en **Netlify Blobs** (no se reescribe el repo ni se hace un deploy por cada cambio).

## Puesta en marcha
1. Subí esta carpeta a un repo (GitHub/GitLab) y conectalo a Netlify, o usá `netlify deploy --prod`.
2. En **Site configuration → Environment variables** creá:
   - `ADMIN_USER`      → tu usuario
   - `ADMIN_PASSWORD`  → una contraseña larga
   - `SESSION_SECRET`  → texto aleatorio de 32+ caracteres (ej: `openssl rand -hex 32`)
3. Hacé el deploy y entrá a `https://TU-SITIO.netlify.app/admin/`.
4. Para probar en local: `npm i -g netlify-cli && npm i && netlify dev` (poné las variables en un `.env`).

## Cómo cargar archivos a la carpeta template
- **Desde el panel**: arrastrá archivos o carpetas completas a la zona punteada (o “Elegir archivos / carpeta”).
- **Desde el repo**: copiá los archivos dentro de `/template`, hacé deploy y tocá **Importar del repo**.
  Solo agrega los nuevos; si ya existen te pregunta si querés sobrescribir.

## Qué se puede editar
| Tipo | Editor visual |
|------|---------------|
| JSON | Árbol completo: textos, números, sí/no, grupos y listas (agregar, quitar, renombrar campos). Los colores `#hex` tienen selector. |
| HTML | Textos, enlaces (`href`), imágenes (`src`/`alt`), título y metadatos, estilos en línea (`style`), y bloques `<style>`/`<script>` incrustados, agrupados por sección. Buscador incluido. |
| CSS  | Variables/colores con selector de color y todas las reglas (incluye `@media`). |
| JS   | Variables simples (`const x = "texto"`, números, sí/no) y textos de objetos de configuración. |
| Todos | Pestaña **Código** (edición libre) y, en HTML, **Vista previa**. |

Atajo: `Ctrl/⌘ + S` guarda.

## Catálogo de productos e imágenes
Mirá **ESTRUCTURA.md**: explica cómo ordenar `template/catalogo/` para que el panel lo detecte y
muestre una vista de tarjetas con foto, buscador, categorías, y botones para agregar, duplicar,
mover y eliminar productos. Las imágenes se pueden cambiar por URL o subiendo desde la PC.

## Cómo se publica el sitio
- `https://TU-SITIO.netlify.app/` muestra el **index.html** de la carpeta template.
- Los archivos relacionados salen de la misma carpeta con rutas normales: `css/style.css` → `/css/style.css`,
  `catalogo/catalogo.json` → `/catalogo/catalogo.json`. También siguen disponibles bajo `/t/...`.
- `https://TU-SITIO.netlify.app/admin/` es el panel con inicio de sesión.
- Páginas sin extensión funcionan: `/tienda` muestra `tienda.html`.
- Si todavía no subiste un `index.html`, la portada muestra un aviso con el enlace al panel.
- Todo se cachea 60 s en el CDN de Netlify para reducir invocaciones; un cambio puede tardar hasta un minuto en verse.
- Los nombres `api/`, `admin/` y `t/` están reservados y no se pueden usar como carpetas en la raíz del sitio.

## Seguridad
- Sesión con cookie firmada (HMAC), `HttpOnly`, `Secure`, `SameSite=Strict`, 12 h de duración.
- Comparación de credenciales en tiempo constante, retraso y límite de intentos fallidos.
- Las escrituras exigen un header propio (protección CSRF).
- Rutas validadas (sin `..`, sin archivos ocultos, solo extensiones permitidas).
- Todo lo que está en la carpeta template es **público** (menos el panel): no guardes secretos en esos archivos.

## Notas
- El editor visual de HTML normaliza el documento al guardar (lo pasa por el parser del navegador).
- Al editar CSS visualmente, el archivo se reformatea y se pierden los comentarios dentro de reglas.
- Tamaño máximo por archivo: 4 MB.
