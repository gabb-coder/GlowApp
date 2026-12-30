// A code or password is noted first, then checked, as the app does it.
const noted = async (client, kind, guess, next) => {
  const { data, error } = await client.rpc('note_guess', { p_kind: kind, p_guess: guess })
  if (error) return { data: null, error }
  return data ? next() : { data: 'too_many_tries', error: null }
}
export const joinWith = (client, args) => noted(client, 'invite', args.p_code, () => client.rpc('join_with_invite', args))
export const changePassword = (client, p_current, p_new) =>
  noted(client, 'password', p_current, () => client.rpc('change_my_password', { p_current, p_new }))
