import { useEffect, useState } from 'react'

// The key in a one-time link. Opening another link in the same tab changes only this part, so start afresh.
export function useLinkToken() {
  const [token] = useState(() => location.hash.slice(1))
  useEffect(() => {
    const again = () => location.reload()
    addEventListener('hashchange', again)
    return () => removeEventListener('hashchange', again)
  }, [])
  return token
}
