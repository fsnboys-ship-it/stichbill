import type { SyntheticEvent } from "react";

// Uppercase initials only. Preserve the rest of a name, including initials and mixed case.
export function capitalizeWords(value: string) {
  return value.replace(/(^|[\s,\-])\p{Ll}/gu, (part) => part.toUpperCase());
}

// Use the same behaviour for controlled billing inputs and native FormData fields.
export function wordInput(change?: (value: string) => void) {
  function update(event: SyntheticEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const text = input.value;
    const value = (event.nativeEvent as InputEvent).isComposing
      ? text
      : capitalizeWords(text);
    if (text !== value) {
      const { selectionStart, selectionEnd } = input;
      input.value = value;
      if (selectionStart !== null && selectionEnd !== null) {
        input.setSelectionRange(
          capitalizeWords(text.slice(0, selectionStart)).length,
          capitalizeWords(text.slice(0, selectionEnd)).length,
        );
      }
    }
    change?.(value);
  }
  return {
    autoCapitalize: "words",
    onChange: update,
    onCompositionEnd: update,
  };
}
