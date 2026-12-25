import { useEffect } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Icon } from './icons';

// Only the formatting the server accepts is enabled. StarterKit v3 ships Bold,
// Italic and Underline, so all three marks exist without extra extensions.
export const extensions = [StarterKit.configure({
  heading: { levels: [1, 2] },
  blockquote: false, code: false, codeBlock: false, hardBreak: false,
  horizontalRule: false, link: false, strike: false, trailingNode: false,
})];

const DIVIDER = 'divider';
const BUTTONS = [
  { key: 'bold', label: 'Bold', icon: 'bold', shortcut: 'Ctrl+B', run: (c) => c.toggleBold() },
  { key: 'italic', label: 'Italic', icon: 'italic', shortcut: 'Ctrl+I', run: (c) => c.toggleItalic() },
  { key: 'underline', label: 'Underline', icon: 'underline', shortcut: 'Ctrl+U', run: (c) => c.toggleUnderline() },
  DIVIDER,
  { key: 'h1', label: 'Heading 1', icon: 'heading1', active: (e) => e.isActive('heading', { level: 1 }), run: (c) => c.toggleHeading({ level: 1 }) },
  { key: 'h2', label: 'Heading 2', icon: 'heading2', active: (e) => e.isActive('heading', { level: 2 }), run: (c) => c.toggleHeading({ level: 2 }) },
  DIVIDER,
  { key: 'bullet', label: 'Bulleted list', icon: 'bulletList', active: (e) => e.isActive('bulletList'), run: (c) => c.toggleBulletList() },
  { key: 'numbered', label: 'Numbered list', icon: 'orderedList', active: (e) => e.isActive('orderedList'), run: (c) => c.toggleOrderedList() },
];

const isActive = (editor, button) => (button.active ? button.active(editor) : editor.isActive(button.key));

export default function Editor({ initial, readOnly, onChange, toolbar = true }) {
  const editor = useEditor({
    extensions,
    content: initial.content.length ? initial : { type: 'doc', content: [{ type: 'paragraph' }] },
    editable: !readOnly,
    shouldRerenderOnTransaction: true, // keeps the toolbar state current
    editorProps: { attributes: { 'aria-label': toolbar ? 'Document content' : 'Version preview', spellcheck: 'true' } },
    onUpdate: ({ editor: instance }) => toolbar && onChange(instance.getJSON()),
  });

  useEffect(() => { editor?.setEditable(!readOnly, false); }, [editor, readOnly]);
  if (!editor) return null;

  return (
    <>
      {toolbar && (
        <div className={`toolbar${readOnly ? ' is-readonly' : ''}`} role="toolbar" aria-label="Formatting">
          <div className="toolbar-group">
            <button type="button" className="tool" title="Undo (Ctrl+Z)" aria-label="Undo"
              disabled={readOnly || !editor.can().undo()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().undo().run()}><Icon name="undo" /></button>
            <button type="button" className="tool" title="Redo (Ctrl+Shift+Z)" aria-label="Redo"
              disabled={readOnly || !editor.can().redo()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().redo().run()}><Icon name="redo" /></button>
          </div>
          {BUTTONS.map((button, index) => (button === DIVIDER ? (
            <span key={`divider-${index}`} className="tool-divider" aria-hidden="true" />
          ) : (
            <button key={button.key} type="button" className="tool" data-active={isActive(editor, button)}
              title={button.shortcut ? `${button.label} (${button.shortcut})` : button.label}
              aria-label={button.label} aria-pressed={isActive(editor, button)} disabled={readOnly}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => button.run(editor.chain().focus()).run()}>
              <Icon name={button.icon} />
            </button>
          )))}
          {readOnly && <span className="toolbar-note">Read-only — you have view access</span>}
        </div>
      )}
      <div className={`paper${toolbar ? '' : ' preview'}`}>
        <EditorContent editor={editor} />
      </div>
    </>
  );
}
