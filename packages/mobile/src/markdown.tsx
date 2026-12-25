import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { reveal, revealed } from './reveal'

const plugins = [remarkGfm]

interface Node {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

/** After Markdown is read, so a character written as an entity shows too. */
function showHidden() {
  const walk = (node: Node): void => {
    node.children = node.children?.flatMap((child): Node[] => {
      if (child.type !== 'text') {
        walk(child)
        return [child]
      }
      return reveal(child.value ?? '', true).map((p) => (p.mark
        ? { type: 'element', tagName: 'mark', properties: {}, children: [{ type: 'text', value: p.text }] }
        : { type: 'text', value: p.text }))
    })
  }
  return walk
}
const after = [showHidden]

// Written by agents: raw HTML stays text, and nothing is fetched to show it.
const parts: Components = {
  a: ({ href, children }) => (/^https?:/i.test(href ?? '') ? <a href={href} target="_blank" rel="noopener noreferrer" title={href}>{children}</a> : <>{children}</>),
  img: ({ alt }) => <>[圖片{alt ? `：${revealed(alt)}` : ''}]</>,
  table: ({ children }) => <div className="table"><table>{children}</table></div>,
}

export default function Doc({ text, className }: { text: string; className?: string }) {
  return <div className={`doc ${className ?? ''}`}><Markdown remarkPlugins={plugins} rehypePlugins={after} components={parts}>{text}</Markdown></div>
}
