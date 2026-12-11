import { useLayoutEffect, useRef } from 'react'

// Looks and behaves like a one-line text input (Enter submits the form, no line
// breaks), but wraps and grows taller so long text stays fully visible.
export default function GrowingTextarea({ onChange, ...props }) {
  const ref = useRef(null)

  useLayoutEffect(() => {
    const el = ref.current
    function fit() {
      el.style.height = 'auto'
      // scrollHeight leaves out the borders, which border-box height includes.
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [props.value])

  return (
    <textarea
      {...props}
      ref={ref}
      rows={1}
      className="growing-textarea"
      // Pasted line breaks become spaces; comments display as a single paragraph.
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
      onKeyDown={(e) => {
        // Enter also confirms an IME suggestion; that shouldn't submit.
        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
        e.preventDefault()
        // Same as an input: a disabled submit button (empty, saving) blocks Enter.
        const submit = e.currentTarget.form?.querySelector('[type="submit"]')
        if (submit && !submit.disabled) submit.click()
      }}
    />
  )
}
