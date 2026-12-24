import katex from 'katex';

/** Options for build-time KaTeX math rendering. */
export interface RenderTexOptions {
  /** Renders centered block display math when `true`, inline math otherwise. */
  displayMode?: boolean;
}

/**
 * Renders a LaTeX expression to static HTML + MathML at build time with zero
 * client-side JavaScript. Throws on syntax or strict-mode errors so broken
 * equations fail the build instead of leaking raw TeX.
 */
export function renderTex(tex: string, options: RenderTexOptions = {}): string {
  const {displayMode = false} = options;
  return katex.renderToString(tex, {
    displayMode,
    output: 'htmlAndMathml',
    throwOnError: true,
    strict: 'error',
  });
}

/** Wraps a display-mode KaTeX equation in an accessible horizontal scroll frame. */
export function renderTexBlock(tex: string, ariaLabel?: string): string {
  const html = renderTex(tex, {displayMode: true});
  const labelAttr = ariaLabel
    ? ` role="region" tabindex="0" aria-label="${ariaLabel.replace(/"/g, '&quot;')}"`
    : '';
  return `<div class="spec-math-block"${labelAttr}>${html}</div>`;
}
