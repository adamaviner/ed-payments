// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, expect, test } from 'vitest'
import { useLatest } from './hooks.js'

afterEach(cleanup)

function Probe({ value, seen }: { value: number; seen: number[] }) {
  const latest = useLatest(value)
  useLayoutEffect(() => {
    seen.push(latest.current)
  })
  return null
}

test('useLatest holds the new value before any layout effect after it reads it, as an SDK callback might', () => {
  const seen: number[] = []
  const { rerender } = render(<Probe value={1} seen={seen} />)
  rerender(<Probe value={2} seen={seen} />)
  expect(seen).toEqual([1, 2])
})
