import { useEffect } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

// Only the formatting the server accepts is enabled.
export const extensions = [StarterKit.configure({
  heading: { levels: [1, 2] },
  blockquote: false, code: false, codeBlock: false, hardBreak: false,
  horizontalRule: false, link: false, strike: false, trailingNode: false,
})];

const BUTTONS = [
  ['Bold', 'B', 'bold', (c) => c.toggleBold()],
  ['Italic', 'I', 'italic', (c) => c.toggleItalic()],
  ['Underline', 'U', 'underline', (c) => c.toggleUnderline()],
  ['Heading 1', 'H1', 'heading', (c) => c.toggleHeading({ level: 1 }), { level: 1 }],
  ['Heading 2', 'H2', 'heading', (c) => c.toggleHeading({ level: 2 }), { level: 2 }],
  ['Bulleted list', '• List', 'bulletList', (c) => c.toggleBulletList()],
  ['Numbered list', '1. List', 'orderedList', (c) => c.toggleOrderedList()],
];

export default function Editor({ initial, disabled, onChange }) {
  const editor = useEditor({
    extensions,
    content: initial.content.length ? initial : { type: 'doc', content: [{ type: 'paragraph' }] },
    shouldRerenderOnTransaction: true, // keeps the active buttons current
    editorProps: { attributes: { 'aria-label': 'Content' } },
    onUpdate: ({ editor }) => onChange(editor.getJSON()),
  });
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  if (!editor) return null;
  return (
    <>
      <div className="toolbar">
        {BUTTONS.map(([label, face, name, toggle, attrs]) => (
          <button key={label} type="button" title={label} aria-label={label} data-mark={name}
            onMouseDown={(e) => e.preventDefault()} disabled={disabled} aria-pressed={editor.isActive(name, attrs)}
            onClick={() => toggle(editor.chain().focus()).run()}>{face}</button>
        ))}
      </div>
      <EditorContent editor={editor} />
    </>
  );
}
