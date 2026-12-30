// "Joel Tan" is greeted as Joel. Longer names, such as Tan Wei Ming, may start
// with the family name, so they are left whole.
export function firstName(name = '') {
  const parts = name.trim().split(/\s+/)
  return parts.length === 2 ? parts[0] : name.trim()
}
