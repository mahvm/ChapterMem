'use client';

import { useEffect, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import CharacterCount from '@tiptap/extension-character-count';
import { fontFamilyCss, type FontPreset } from './formatBody';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function textToHtml(value: string): string {
  const paragraphs = value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean);

  if (paragraphs.length === 0) return '<p></p>';
  return paragraphs.map((line) => `<p>${escapeHtml(line)}</p>`).join('');
}

export function ChapterBodyEditor({
  value,
  onChange,
  font,
  fontSize,
  lineHeight,
  contentWidth,
  indent,
  paragraphSpacing,
  onComposingChange,
  onBlur,
}: {
  value: string;
  onChange: (value: string) => void;
  font: FontPreset;
  fontSize: number;
  lineHeight: number;
  contentWidth: number;
  indent: boolean;
  paragraphSpacing: boolean;
  onComposingChange?: (composing: boolean) => void;
  onBlur?: () => void;
}) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onComposingChangeRef = useRef(onComposingChange);
  onComposingChangeRef.current = onComposingChange;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        bold: false,
        italic: false,
        strike: false,
        code: false,
        heading: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
      }),
      Placeholder.configure({
        placeholder: '开始创作……',
      }),
      CharacterCount,
    ],
    content: textToHtml(value),
    editorProps: {
      attributes: {
        class: 'chapter-prosemirror',
        spellcheck: 'false',
      },
      handleDOMEvents: {
        compositionstart: () => {
          onComposingChangeRef.current?.(true);
          return false;
        },
        compositionend: () => {
          onComposingChangeRef.current?.(false);
          return false;
        },
        blur: () => {
          onBlurRef.current?.();
          return false;
        },
      },
    },
    onUpdate: ({ editor: current }) => {
      onChangeRef.current(current.getText({ blockSeparator: '\n' }));
    },
  });

  useEffect(() => {
    if (!editor) return;
    const current = editor.getText({ blockSeparator: '\n' });
    if (current !== value) {
      editor.commands.setContent(textToHtml(value), { emitUpdate: false });
    }
  }, [editor, value]);

  return (
    <div
      className="chapter-tiptap mx-auto"
      data-indent={indent ? 'true' : 'false'}
      data-gap={paragraphSpacing ? 'true' : 'false'}
      style={{
        maxWidth: `${contentWidth}%`,
        fontFamily: fontFamilyCss(font),
        fontSize: `${fontSize}px`,
        lineHeight,
      }}
    >
      {editor ? (
        <EditorContent editor={editor} />
      ) : (
        <div className="chapter-prosemirror">
          {value
            .replace(/\r\n?/g, '\n')
            .split('\n')
            .filter(Boolean)
            .map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
        </div>
      )}
    </div>
  );
}
