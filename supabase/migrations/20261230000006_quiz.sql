-- The quiz: ten questions on one chapter of the Bible.
-- The right answers have their own table, because row level security hides rows, not columns.

create table public.quizzes (
  id uuid primary key default gen_random_uuid(),
  -- A code from src/text/books.js, so the title can be shown in either language.
  book text not null check (book ~ '^[1-3]?[A-Z]{2,3}$'),
  chapter smallint not null check (chapter between 1 and 150),
  closes_at timestamptz not null,
  -- Empty while it is a draft.
  opened_at timestamptz,
  created_at timestamptz not null default now()
);

-- Anything may be empty in a draft. Opening the quiz checks that nothing is missing.
create table public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  position smallint not null check (position between 1 and 10),
  question text not null check (length(question) <= 200),
  question_zh text not null check (length(question_zh) <= 200),
  options text[] not null,
  options_zh text[] not null,
  -- Where to look it up in the quiz's chapter, such as 14 or 14-15.
  verse text not null check (verse ~ '^([1-9][0-9]{0,2}(-[1-9][0-9]{0,2})?)?$'),
  check (cardinality(options) = 4 and array_position(options, null) is null and length(array_to_string(options, '')) <= 320),
  check (cardinality(options_zh) = 4 and array_position(options_zh, null) is null and length(array_to_string(options_zh, '')) <= 320),
  unique (quiz_id, position)
);

create table public.quiz_keys (
  question_id uuid primary key references public.quiz_questions (id) on delete cascade,
  right_option smallint check (right_option between 1 and 4),
  why text not null check (length(why) <= 200),
  why_zh text not null check (length(why_zh) <= 200)
);

-- The first answer is the one that counts. Trying again for practice is not stored.
create table public.quiz_answers (
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  question_id uuid not null references public.quiz_questions (id) on delete cascade,
  picked smallint not null check (picked between 1 and 4),
  answered_at timestamptz not null default now(),
  primary key (person_id, question_id)
);
create index on public.quiz_answers (question_id);

alter table public.quizzes enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_keys enable row level security;
alter table public.quiz_answers enable row level security;
revoke all on public.quizzes, public.quiz_questions, public.quiz_keys, public.quiz_answers from anon, authenticated;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
create function private.can_use_quiz() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active() and (private.feature_on('quiz') or private.is_developer())
$$;

create function private.writes_quizzes() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.can_use_quiz() and exists (
    select 1 from public.leader_areas a join public.profiles p on p.id = a.person_id
    where p.id = auth.uid() and p.level = 'leader' and a.area = 'quizzes'))
$$;
revoke execute on function private.can_use_quiz(), private.writes_quizzes() from public, anon, authenticated;
grant execute on function private.can_use_quiz(), private.writes_quizzes() to authenticated;

-- quizzes: everyone once open, drafts only by quiz leaders and developers, who make them.
-- A closed quiz stays closed, because its answers can be read from then on.
grant select, delete on public.quizzes to authenticated;
grant insert (id, book, chapter, closes_at) on public.quizzes to authenticated;
grant update (closes_at) on public.quizzes to authenticated;
create policy "see open quizzes" on public.quizzes for select to authenticated
  using ((select private.writes_quizzes()) or (opened_at is not null and (select private.can_use_quiz())));
create policy "quiz leaders make quizzes" on public.quizzes for insert to authenticated
  with check ((select private.writes_quizzes()));
create policy "quiz leaders move the closing time" on public.quizzes for update to authenticated
  using ((select private.writes_quizzes()) and (opened_at is null or closes_at > now()))
  with check ((select private.writes_quizzes()) and (opened_at is null or closes_at > now()));
create policy "quiz leaders delete quizzes" on public.quizzes for delete to authenticated
  using ((select private.writes_quizzes()));

-- quiz_questions: follow their quiz. The inner select obeys the rules above.
-- They are written only by save_quiz_question, below.
grant select on public.quiz_questions to authenticated;
create policy "see questions for quizzes you can see" on public.quiz_questions for select to authenticated
  using (exists (select 1 from public.quizzes q where q.id = quiz_id));

-- quiz_answers: your own. You answer only for yourself, once, while the quiz is open.
grant select on public.quiz_answers to authenticated;
grant insert (question_id, picked) on public.quiz_answers to authenticated;
create policy "see your own answers" on public.quiz_answers for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_quiz()));
create policy "answer for yourself" on public.quiz_answers for insert to authenticated
  with check (person_id = (select auth.uid()) and (select private.can_use_quiz()) and exists (
    select 1 from public.quiz_questions n join public.quizzes q on q.id = n.quiz_id
    where n.id = question_id and q.opened_at is not null and q.closes_at > now()));

-- quiz_keys: the right answer to a question you have answered, or to any once the quiz has closed.
-- The app saves an answer in one request and reads the right one in the next. No single request may do both:
-- a caller could make it fail after seeing the right answer, which would undo their own.
grant select on public.quiz_keys to authenticated;
create policy "quiz leaders see right answers" on public.quiz_keys for select to authenticated
  using ((select private.writes_quizzes()));
create policy "see the right answer after yours" on public.quiz_keys for select to authenticated
  using (exists (select 1 from public.quiz_answers a where a.question_id = quiz_keys.question_id));
create policy "see right answers once it closes" on public.quiz_keys for select to authenticated
  using (exists (select 1 from public.quiz_questions n join public.quizzes q on q.id = n.quiz_id
    where n.id = question_id and q.opened_at is not null and q.closes_at <= now()));

------------------------------------------------------------------------------
-- Your quizzes
------------------------------------------------------------------------------
create function private.question_is_ready(n public.quiz_questions, k public.quiz_keys) returns boolean
language sql immutable set search_path = '' as $$
  select btrim(n.question) <> '' and btrim(n.question_zh) <> '' and n.verse <> '' and k.right_option is not null
    and not exists (select 1 from unnest(n.options || n.options_zh) as option where btrim(option) = '')
$$;
revoke execute on function private.question_is_ready(public.quiz_questions, public.quiz_keys) from public, anon, authenticated;
grant execute on function private.question_is_ready(public.quiz_questions, public.quiz_keys) to authenticated;

-- Every quiz you can see, with how far you got. "ready" counts finished questions, for whoever is writing it.
create function public.my_quizzes()
returns table (id uuid, book text, chapter smallint, closes_at timestamptz, state text, ready int, answered int, score int)
language sql stable set search_path = '' as $$
  select q.id, q.book, q.chapter, q.closes_at,
    case when q.opened_at is null then 'draft' when q.closes_at > now() then 'open' else 'closed' end,
    count(*) filter (where private.question_is_ready(n, k))::int,
    count(a.picked)::int, count(*) filter (where a.picked = k.right_option)::int
  from public.quizzes q
  left join public.quiz_questions n on n.quiz_id = q.id
  left join public.quiz_keys k on k.question_id = n.id
  left join public.quiz_answers a on a.question_id = n.id and a.person_id = auth.uid()
  group by q.id
  order by q.closes_at desc, q.created_at desc
$$;

------------------------------------------------------------------------------
-- Results. This reads everyone's answers, so it gives back only totals.
------------------------------------------------------------------------------
-- Empty until you have finished or the quiz has closed, except for whoever writes quizzes. A cell, and the question most people missed,
-- show only once three people have finished: with fewer, an average would give away someone's score.
-- A cell's leader also gets the score of each person in it.
create function public.quiz_results(p_quiz uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  quiz public.quizzes;
  see_cells boolean := private.feature_on('cell_groups') or private.is_developer();
begin
  select * into quiz from public.quizzes where id = p_quiz and opened_at is not null;
  if quiz.id is null or not private.can_use_quiz() then return null; end if;
  if quiz.closes_at > now() and not private.writes_quizzes() and (
    select count(*) from public.quiz_answers a join public.quiz_questions n on n.id = a.question_id
    where n.quiz_id = p_quiz and a.person_id = auth.uid()) < 10 then return null; end if;

  return (
    with answers as (
      select a.person_id, n.position, a.picked = k.right_option as is_right
      from public.quiz_questions n join public.quiz_keys k on k.question_id = n.id
        join public.quiz_answers a on a.question_id = n.id
      where n.quiz_id = p_quiz),
    finished as (
      select p.id, p.cell_id, count(*) filter (where a.is_right) as score
      from answers a join public.profiles p on p.id = a.person_id
      where p.status = 'active' group by p.id having count(*) = 10),
    averages as (
      select c.id, c.name, c.name_zh, round(avg(f.score), 1) as average
      from finished f join public.cells c on c.id = f.cell_id
      where see_cells group by c.id having count(*) >= 3),
    missed as (
      select a.position from answers a join finished f on f.id = a.person_id
      where (select count(*) from finished) >= 3
      group by a.position having bool_or(not a.is_right)
      order by count(*) filter (where not a.is_right) desc, a.position limit 1)
    select json_build_object(
      'finished', (select count(*) from finished),
      'people', (select count(*) from public.profiles where status = 'active'),
      'cells', (select coalesce(json_agg(json_build_object('name', name, 'name_zh', name_zh, 'average', average)
        order by average desc, name), '[]') from averages),
      'missed', (select position from missed),
      'scores', (select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'avatar', p.avatar, 'score', f.score)
        order by p.name), '[]') from public.profiles p left join finished f on f.id = p.id
        where p.status = 'active' and private.feature_on('cell_groups') and private.leads_cell(p.cell_id))));
end $$;

------------------------------------------------------------------------------
-- Writing a quiz
------------------------------------------------------------------------------
create function private.log_quiz() returns trigger
language plpgsql security definer set search_path = '' as $$
declare which jsonb := jsonb_build_object('book', coalesce(new.book, old.book), 'chapter', coalesce(new.chapter, old.chapter));
begin
  if tg_op = 'INSERT' then
    perform private.log('quiz_made', null, null, which);
  elsif tg_op = 'DELETE' then
    perform private.log('quiz_deleted', null, null, which);
  elsif new.opened_at is not null and old.opened_at is null then
    perform private.log('quiz_opened', null, null, which);
  elsif new.opened_at is not null and new.closes_at <> old.closes_at then
    perform private.log('quiz_changed', null, null, which);
  end if;
  return null;
end $$;
create trigger log_quiz after insert or update or delete on public.quizzes
  for each row execute function private.log_quiz();

-- Holds the quiz still, so it cannot open halfway through a change.
create function private.quiz_to_write(p_quiz uuid) returns public.quizzes
language plpgsql security definer set search_path = '' as $$
declare quiz public.quizzes;
begin
  if not private.writes_quizzes() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into quiz from public.quizzes where id = p_quiz for update;
  if quiz.id is null then raise exception 'No such quiz' using errcode = '42501'; end if;
  return quiz;
end $$;

-- An open quiz can still be put right. Scores are worked out from the answers, so they follow.
create function public.save_quiz_question(
  p_quiz uuid, p_position int, p_question text, p_question_zh text, p_options text[], p_options_zh text[],
  p_verse text, p_right int, p_why text, p_why_zh text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  quiz public.quizzes := private.quiz_to_write(p_quiz);
  saved public.quiz_questions;
  answer public.quiz_keys;
begin
  insert into public.quiz_questions as n (quiz_id, position, question, question_zh, options, options_zh, verse)
  values (p_quiz, p_position, p_question, p_question_zh, p_options, p_options_zh, p_verse)
  on conflict (quiz_id, position) do update set question = excluded.question, question_zh = excluded.question_zh,
    options = excluded.options, options_zh = excluded.options_zh, verse = excluded.verse
  returning * into saved;
  insert into public.quiz_keys as k (question_id, right_option, why, why_zh)
  values (saved.id, p_right, p_why, p_why_zh)
  on conflict (question_id) do update set right_option = excluded.right_option, why = excluded.why, why_zh = excluded.why_zh
  returning * into answer;
  if quiz.opened_at is not null then
    if not private.question_is_ready(saved, answer) then
      raise exception 'An open quiz cannot have gaps' using errcode = '23514';
    end if;
    perform private.log('quiz_changed', null, null, jsonb_build_object('book', quiz.book, 'chapter', quiz.chapter));
  end if;
end $$;

create function public.open_quiz(p_quiz uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare quiz public.quizzes := private.quiz_to_write(p_quiz);
begin
  if quiz.opened_at is not null then return; end if;
  if quiz.closes_at <= now() then raise exception 'The closing time has passed' using errcode = '23514'; end if;
  if (select count(*) from public.quiz_questions n join public.quiz_keys k on k.question_id = n.id
      where n.quiz_id = p_quiz and private.question_is_ready(n, k)) < 10 then
    raise exception 'Some questions are not finished' using errcode = '23514';
  end if;
  update public.quizzes set opened_at = now() where id = p_quiz;
end $$;

revoke execute on function private.log_quiz(), private.quiz_to_write(uuid) from public, anon, authenticated;
revoke execute on function public.my_quizzes(), public.quiz_results(uuid),
  public.save_quiz_question(uuid, int, text, text, text[], text[], text, int, text, text), public.open_quiz(uuid)
  from public, anon, authenticated;
grant execute on function public.my_quizzes(), public.quiz_results(uuid),
  public.save_quiz_question(uuid, int, text, text, text[], text[], text, int, text, text), public.open_quiz(uuid)
  to authenticated;
