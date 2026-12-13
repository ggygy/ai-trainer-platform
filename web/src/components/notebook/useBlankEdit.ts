// 空位输入框（电脑上代码行里的内联输入框、触屏输入条里的输入框）共用的按键处理：
// 括号引号自动配对、退格删掉空的一对、粘贴的内容整理成一行。
// 这些都是先算出新内容再交给作答器写回 state；浏览器随后会把光标挪到末尾，所以记下光标该在的位置，等内容写回后再放回去。
import { useLayoutEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { backspace, tidyPaste, typeChar, type BlankEdit } from "@app/lib/notebook/blank-edit";

type Field = HTMLInputElement | HTMLTextAreaElement;

export default function useBlankEdit<T extends Field>(value: string, onEdit: (edit: BlankEdit) => void) {
  const ref = useRef<T>(null);
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && caret.current !== null) el.setSelectionRange(Math.min(caret.current, el.value.length), Math.min(caret.current, el.value.length));
    caret.current = null;
  }, [value]);

  /** 写回改过的内容，并记住光标该在的位置 */
  const commit = (edit: BlankEdit) => {
    caret.current = edit.caret;
    onEdit(edit);
  };

  const onKeyDown = (e: KeyboardEvent<T>) => {
    // 输入法组字期间的按键、带修饰键的快捷键不碰
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.currentTarget;
    const from = el.selectionStart ?? el.value.length;
    const to = el.selectionEnd ?? from;
    const edit = e.key === "Backspace" ? backspace(el.value, from, to) : e.key.length === 1 ? typeChar(el.value, from, to, e.key) : null;
    if (!edit) return;
    e.preventDefault();
    if (edit.value === el.value) {
      // 内容没变只是光标跳过去（比如敲了右边的小括号）：不用写回，直接挪光标
      el.setSelectionRange(edit.caret, edit.caret);
      return;
    }
    commit(edit);
  };

  const onPaste = (e: ClipboardEvent<T>) => {
    const raw = e.clipboardData.getData("text");
    if (!raw) return;
    e.preventDefault();
    const el = e.currentTarget;
    const from = el.selectionStart ?? el.value.length;
    const to = el.selectionEnd ?? from;
    const text = tidyPaste(raw);
    commit({ value: el.value.slice(0, from) + text + el.value.slice(to), caret: from + text.length });
  };

  return { ref, onKeyDown, onPaste, commit };
}
