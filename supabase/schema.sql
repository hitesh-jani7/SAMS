-- =====================================================================
--  SAMS - Smart Attendance Management System
--  Database schema for a FREE Supabase project
--  Run this whole file once in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
--  TABLES
-- ---------------------------------------------------------------------

create table if not exists public.departments (
  id                  bigint generated always as identity primary key,
  name                text not null unique,
  code                text,
  theory_threshold    numeric not null default 75,   -- % required (theory group)
  practical_threshold numeric not null default 80,   -- % required (practical group)
  created_at          timestamptz not null default now()
);

create table if not exists public.batches (
  id          bigint generated always as identity primary key,
  name        text not null unique,                  -- e.g. "MBBS 2025-26"
  start_year  int,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Teachers / administrators (they log in with Supabase Auth: email + password)
create table if not exists public.staff (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  full_name     text not null,
  email         text not null,
  mobile        text,
  department_id bigint references public.departments(id),
  role          text not null default 'faculty' check (role in ('admin','faculty')),
  status        text not null default 'pending' check (status in ('pending','active','disabled')),
  created_at    timestamptz not null default now()
);

-- Students are imported by teachers (Excel) and later claim their record.
create table if not exists public.students (
  id          bigint generated always as identity primary key,
  batch_id    bigint not null references public.batches(id),
  roll_no     text not null,
  full_name   text not null,
  mobile      text,
  email       text,
  status      text not null default 'active' check (status in ('active','inactive')),
  created_at  timestamptz not null default now(),
  unique (batch_id, roll_no)
);

-- Student passwords (never readable by anyone through the API)
create table if not exists public.student_auth (
  student_id    bigint primary key references public.students(id) on delete cascade,
  pass_hash     text not null,
  failed_count  int not null default 0,
  locked_until  timestamptz,
  registered_at timestamptz not null default now()
);

-- Student login tokens (only the SHA-256 hash is stored)
create table if not exists public.student_tokens (
  token_hash  text primary key,
  student_id  bigint not null references public.students(id) on delete cascade,
  device_id   text not null,
  created_at  timestamptz not null default now(),
  last_used   timestamptz not null default now()
);

-- Registered mobile devices (one active device per student, one student per device)
create table if not exists public.devices (
  id            bigint generated always as identity primary key,
  student_id    bigint not null references public.students(id) on delete cascade,
  device_id     text not null,
  label         text,
  status        text not null check (status in ('active','pending','revoked','rejected')),
  requested_at  timestamptz not null default now(),
  decided_by    uuid,
  decided_at    timestamptz
);
create unique index if not exists devices_one_active_per_student on public.devices(student_id) where status = 'active';
create unique index if not exists devices_device_once            on public.devices(device_id)  where status = 'active';

create table if not exists public.app_settings (
  key   text primary key,
  value jsonb not null
);

insert into public.app_settings(key, value) values
 ('session_types', '[
    {"code":"theory",    "label":"Theory",    "category":"theory"},
    {"code":"practical", "label":"Practical", "category":"practical"},
    {"code":"tutorial",  "label":"Tutorial",  "category":"theory"},
    {"code":"sdl",       "label":"SDL",       "category":"theory"},
    {"code":"ece",       "label":"ECE",       "category":"practical"},
    {"code":"aetcom",    "label":"AETCOM",    "category":"theory"}
  ]'::jsonb),
 ('qr_interval_sec',        '10'::jsonb),
 ('min_sessions_for_alert', '5'::jsonb),
 ('institution_name',       '"AIIMS Rajkot"'::jsonb)
on conflict (key) do nothing;

create table if not exists public.class_sessions (
  id               uuid primary key default gen_random_uuid(),
  department_id    bigint not null references public.departments(id),
  batch_id         bigint not null references public.batches(id),
  session_type     text not null check (session_type in ('theory','practical','tutorial','sdl','ece','aetcom')),
  topic            text,
  session_date     date not null default ((now() at time zone 'Asia/Kolkata')::date),
  start_time       time not null default ((now() at time zone 'Asia/Kolkata')::time),
  faculty_id       uuid references auth.users(id),
  faculty_name     text,
  status           text not null default 'open' check (status in ('open','closed')),
  secret           text not null default encode(extensions.gen_random_bytes(16), 'hex'),
  qr_interval_sec  int  not null default 10,
  created_at       timestamptz not null default now(),
  closed_at        timestamptz
);
create index if not exists class_sessions_lookup on public.class_sessions(department_id, batch_id, session_date);

create table if not exists public.attendance (
  id          bigint generated always as identity primary key,
  session_id  uuid   not null references public.class_sessions(id) on delete cascade,
  student_id  bigint not null references public.students(id) on delete cascade,
  status      text   not null check (status in ('present','absent')),
  method      text   not null check (method in ('qr','manual','alternative','auto_absent')),
  device_id   text,
  marked_at   timestamptz not null default now(),
  marked_by   uuid,
  note        text,
  unique (session_id, student_id)
);
create index if not exists attendance_student on public.attendance(student_id);

create table if not exists public.attendance_audit (
  id              bigint generated always as identity primary key,
  session_id      uuid   not null references public.class_sessions(id) on delete cascade,
  student_id      bigint not null references public.students(id) on delete cascade,
  old_status      text,
  new_status      text not null,
  old_method      text,
  new_method      text not null,
  reason          text not null,
  changed_by      uuid,
  changed_by_name text,
  changed_at      timestamptz not null default now()
);

create table if not exists public.notifications (
  id          bigint generated always as identity primary key,
  student_id  bigint not null references public.students(id) on delete cascade,
  kind        text not null default 'info',          -- marked | correction | shortage | info
  title       text not null,
  body        text,
  is_read     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_student on public.notifications(student_id, created_at desc);

-- ---------------------------------------------------------------------
--  HELPER FUNCTIONS
-- ---------------------------------------------------------------------

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from staff where user_id = auth.uid() and status = 'active');
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from staff where user_id = auth.uid() and status = 'active' and role = 'admin');
$$;

create or replace function public._require_staff() returns staff
language plpgsql stable security definer set search_path = public as $$
declare r staff;
begin
  select * into r from staff where user_id = auth.uid() and status = 'active';
  if not found then raise exception 'Not authorised (active staff account required)'; end if;
  return r;
end $$;

create or replace function public._norm_mobile(p text) returns text
language sql immutable as $$
  select nullif(right(regexp_replace(coalesce(p,''), '\D', '', 'g'), 10), '');
$$;

-- Returns the student for a valid token (and refreshes last_used)
create or replace function public._student_from_token(p_token text) returns students
language plpgsql security definer set search_path = public, extensions as $$
declare r students; v_hash text;
begin
  v_hash := encode(extensions.digest(coalesce(p_token,''), 'sha256'), 'hex');
  update student_tokens set last_used = now() where token_hash = v_hash;
  select s.* into r from students s join student_tokens t on t.student_id = s.id
   where t.token_hash = v_hash and s.status = 'active';
  if not found then raise exception 'SESSION_EXPIRED'; end if;
  return r;
end $$;

create or replace function public._token_device(p_token text) returns text
language sql stable security definer set search_path = public, extensions as $$
  select device_id from student_tokens where token_hash = encode(extensions.digest(coalesce(p_token,''), 'sha256'), 'hex');
$$;

create or replace function public._type_category(p_type text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select e->>'category' from app_settings, jsonb_array_elements(value) e
                    where key = 'session_types' and e->>'code' = p_type), 'theory');
$$;

create or replace function public._type_label(p_type text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select e->>'label' from app_settings, jsonb_array_elements(value) e
                    where key = 'session_types' and e->>'code' = p_type), p_type);
$$;

create or replace function public.server_time() returns timestamptz
language sql volatile as $$ select clock_timestamp(); $$;

-- ---------------------------------------------------------------------
--  STAFF ACCOUNTS
-- ---------------------------------------------------------------------

-- Called once after a teacher signs up. The very first account becomes the active Admin.
create or replace function public.register_staff(p_name text, p_mobile text, p_department_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text; v_first boolean; v_role text; v_status text;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  select email into v_email from auth.users where id = auth.uid();
  v_first := not exists(select 1 from staff where role = 'admin');
  v_role := case when v_first then 'admin' else 'faculty' end;
  v_status := case when v_first then 'active' else 'pending' end;
  insert into staff(user_id, full_name, email, mobile, department_id, role, status)
  values (auth.uid(), trim(p_name), v_email, p_mobile, p_department_id, v_role, v_status)
  on conflict (user_id) do update set full_name = excluded.full_name, mobile = excluded.mobile,
       department_id = coalesce(excluded.department_id, staff.department_id);
  select role, status into v_role, v_status from staff where user_id = auth.uid();
  return jsonb_build_object('role', v_role, 'status', v_status);
end $$;

create or replace function public.admin_update_staff(p_user uuid, p_role text, p_status text, p_department_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only an admin can manage staff'; end if;
  if p_user = auth.uid() and (p_status <> 'active' or p_role <> 'admin') then
    raise exception 'You cannot remove your own admin access';
  end if;
  update staff set role = p_role, status = p_status, department_id = p_department_id where user_id = p_user;
end $$;

-- Departments list for the (not yet approved) sign-up form
create or replace function public.public_departments() returns table(id bigint, name text)
language sql stable security definer set search_path = public as $$
  select id, name from departments order by name;
$$;

create or replace function public.public_batches() returns table(id bigint, name text)
language sql stable security definer set search_path = public as $$
  select id, name from batches where active order by name desc;
$$;

-- ---------------------------------------------------------------------
--  STUDENT ACCOUNTS (custom login: mobile / email / roll no + password)
-- ---------------------------------------------------------------------

create or replace function public._issue_token(p_student bigint, p_device text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_token text;
begin
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into student_tokens(token_hash, student_id, device_id)
  values (encode(extensions.digest(v_token, 'sha256'), 'hex'), p_student, p_device);
  return v_token;
end $$;

create or replace function public.student_register(p_batch_id bigint, p_roll_no text, p_contact text,
                                                   p_password text, p_device_id text, p_device_label text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s students; v_c text := lower(trim(coalesce(p_contact,'')));
begin
  if length(coalesce(p_password,'')) < 6 then raise exception 'Password must have at least 6 characters'; end if;
  if length(coalesce(p_device_id,'')) < 16 then raise exception 'Device could not be identified'; end if;

  select * into s from students
   where batch_id = p_batch_id and lower(trim(roll_no)) = lower(trim(p_roll_no)) and status = 'active';
  if not found then raise exception 'Roll number not found in this batch. Please contact your teacher.'; end if;

  if not ( (s.email is not null and lower(trim(s.email)) = v_c)
        or (s.mobile is not null and _norm_mobile(s.mobile) = _norm_mobile(v_c)) ) then
    raise exception 'Mobile number / email does not match college records. Please contact your teacher.';
  end if;

  if exists(select 1 from student_auth where student_id = s.id) then
    raise exception 'This student is already registered. If you changed your phone, please contact your teacher.';
  end if;

  if exists(select 1 from devices where device_id = p_device_id and status = 'active') then
    raise exception 'This phone is already registered to another student. One phone can be registered to only one student.';
  end if;

  insert into student_auth(student_id, pass_hash) values (s.id, extensions.crypt(p_password, extensions.gen_salt('bf')));
  insert into devices(student_id, device_id, label, status, decided_at) values (s.id, p_device_id, left(p_device_label, 200), 'active', now());
  insert into notifications(student_id, kind, title, body)
  values (s.id, 'info', 'Welcome to SAMS', 'Your account and this phone are now registered.');

  return jsonb_build_object('token', _issue_token(s.id, p_device_id), 'name', s.full_name);
end $$;

create or replace function public.student_login(p_identifier text, p_password text, p_device_id text, p_device_label text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id text := lower(trim(coalesce(p_identifier,'')));
  v_ids bigint[]; s students; a student_auth; v_dev text;
begin
  if position('@' in v_id) > 0 then
    select array_agg(id) into v_ids from students where lower(trim(email)) = v_id and status = 'active';
  elsif v_id ~ '^\+?[0-9 \-]{10,15}$' then
    select array_agg(id) into v_ids from students where _norm_mobile(mobile) = _norm_mobile(v_id) and status = 'active';
  else
    select array_agg(id) into v_ids from students where lower(trim(roll_no)) = v_id and status = 'active';
  end if;

  if v_ids is null then raise exception 'Invalid login details'; end if;
  if array_length(v_ids, 1) > 1 then raise exception 'More than one student matches. Please log in with your mobile number.'; end if;

  select * into s from students where id = v_ids[1];
  select * into a from student_auth where student_id = s.id;
  if not found then raise exception 'You have not registered yet. Please use "New registration".'; end if;
  if a.locked_until is not null and a.locked_until > now() then
    raise exception 'Too many wrong attempts. Try again after 15 minutes.';
  end if;

  if a.pass_hash <> extensions.crypt(coalesce(p_password,''), a.pass_hash) then
    update student_auth set failed_count = failed_count + 1,
           locked_until = case when failed_count + 1 >= 8 then now() + interval '15 minutes' else null end
     where student_id = s.id;
    -- return (not raise) so that the failed-attempt counter is saved
    return jsonb_build_object('ok', false, 'error', 'Invalid login details');
  end if;
  update student_auth set failed_count = 0, locked_until = null where student_id = s.id;

  -- Device check
  if exists(select 1 from devices where student_id = s.id and device_id = p_device_id and status = 'active') then
    v_dev := 'active';
  elsif not exists(select 1 from devices where student_id = s.id and status = 'active')
        and not exists(select 1 from devices where device_id = p_device_id and status = 'active') then
    -- No phone registered (e.g. after a teacher reset): register this one
    insert into devices(student_id, device_id, label, status, decided_at) values (s.id, p_device_id, left(p_device_label,200), 'active', now());
    v_dev := 'active';
  else
    if not exists(select 1 from devices where student_id = s.id and device_id = p_device_id and status = 'pending') then
      insert into devices(student_id, device_id, label, status) values (s.id, p_device_id, left(p_device_label,200), 'pending');
    end if;
    v_dev := 'pending';
  end if;

  return jsonb_build_object('ok', true, 'token', _issue_token(s.id, p_device_id), 'name', s.full_name, 'device', v_dev);
end $$;

create or replace function public.student_logout(p_token text) returns void
language sql security definer set search_path = public, extensions as $$
  delete from student_tokens where token_hash = encode(extensions.digest(coalesce(p_token,''), 'sha256'), 'hex');
$$;

create or replace function public.student_me(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s students; v_dev text; v_inst jsonb;
begin
  s := _student_from_token(p_token);
  v_dev := _token_device(p_token);
  select value into v_inst from app_settings where key = 'institution_name';
  return jsonb_build_object(
    'id', s.id, 'name', s.full_name, 'roll_no', s.roll_no, 'mobile', s.mobile, 'email', s.email,
    'batch', (select name from batches where id = s.batch_id),
    'institution', v_inst,
    'device', coalesce((select status from devices where student_id = s.id and device_id = v_dev
                         order by requested_at desc limit 1), 'unknown'),
    'unread', (select count(*) from notifications where student_id = s.id and not is_read));
end $$;

create or replace function public.student_change_password(p_token text, p_old text, p_new text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare s students; a student_auth;
begin
  s := _student_from_token(p_token);
  select * into a from student_auth where student_id = s.id;
  if a.pass_hash <> extensions.crypt(coalesce(p_old,''), a.pass_hash) then raise exception 'Current password is wrong'; end if;
  if length(coalesce(p_new,'')) < 6 then raise exception 'New password must have at least 6 characters'; end if;
  update student_auth set pass_hash = extensions.crypt(p_new, extensions.gen_salt('bf')) where student_id = s.id;
end $$;

-- ---------------------------------------------------------------------
--  CLASS SESSIONS + DYNAMIC QR
--  QR text = SAMS1.<session_uuid>.<time_window>.<signature>
--  signature = first 16 hex of HMAC-SHA256(secret, "<session_uuid>:<time_window>")
--  time_window = floor(unix_seconds / qr_interval_sec)  -> QR changes every few seconds
-- ---------------------------------------------------------------------

create or replace function public.start_session(p_department_id bigint, p_batch_id bigint, p_type text,
                                                p_topic text, p_date date)
returns class_sessions language plpgsql security definer set search_path = public as $$
declare me staff; r class_sessions; v_int int;
begin
  me := _require_staff();
  if me.role <> 'admin' and me.department_id is not null and me.department_id <> p_department_id then
    raise exception 'You can start sessions only for your own department';
  end if;
  select coalesce((value)::text::int, 10) into v_int from app_settings where key = 'qr_interval_sec';
  insert into class_sessions(department_id, batch_id, session_type, topic, session_date, faculty_id, faculty_name, qr_interval_sec)
  values (p_department_id, p_batch_id, p_type, nullif(trim(p_topic),''),
          coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date), auth.uid(), me.full_name, coalesce(v_int,10))
  returning * into r;
  return r;
end $$;

create or replace function public.mark_attendance(p_token text, p_qr text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s students; v_dev text; p text[]; v_sid uuid; v_w bigint; v_now_w bigint; v_sig text;
  cs class_sessions; v_rows int; v_dept text;
begin
  s := _student_from_token(p_token);
  v_dev := _token_device(p_token);

  if not exists(select 1 from devices where student_id = s.id and device_id = v_dev and status = 'active') then
    return jsonb_build_object('ok', false, 'message', 'This phone is not your registered device. Contact your teacher to change your device.');
  end if;

  p := string_to_array(trim(coalesce(p_qr,'')), '.');
  if coalesce(array_length(p,1),0) <> 4 or p[1] <> 'SAMS1' then
    return jsonb_build_object('ok', false, 'message', 'This is not a SAMS attendance QR code.');
  end if;
  begin
    v_sid := p[2]::uuid; v_w := p[3]::bigint;
  exception when others then
    return jsonb_build_object('ok', false, 'message', 'Invalid QR code.');
  end;

  select * into cs from class_sessions where id = v_sid;
  if not found then return jsonb_build_object('ok', false, 'message', 'Invalid QR code.'); end if;
  if cs.status <> 'open' then return jsonb_build_object('ok', false, 'message', 'Attendance for this class is closed.'); end if;
  if cs.created_at < now() - interval '6 hours' then
    return jsonb_build_object('ok', false, 'message', 'This class session has expired.');
  end if;
  if cs.batch_id <> s.batch_id then
    return jsonb_build_object('ok', false, 'message', 'This class is not for your batch.');
  end if;

  v_now_w := floor(extract(epoch from clock_timestamp()) / cs.qr_interval_sec);
  if v_w < v_now_w - 1 or v_w > v_now_w + 1 then
    return jsonb_build_object('ok', false, 'message', 'QR code expired. Scan the code currently shown on the screen.');
  end if;
  v_sig := left(encode(extensions.hmac(cs.id::text || ':' || v_w::text, cs.secret, 'sha256'), 'hex'), 16);
  if v_sig <> lower(p[4]) then
    return jsonb_build_object('ok', false, 'message', 'Invalid QR code.');
  end if;

  insert into attendance(session_id, student_id, status, method, device_id)
  values (cs.id, s.id, 'present', 'qr', v_dev)
  on conflict (session_id, student_id) do nothing;
  get diagnostics v_rows = row_count;

  select name into v_dept from departments where id = cs.department_id;
  if v_rows = 0 then
    return jsonb_build_object('ok', true, 'already', true, 'message', 'Your attendance is already marked for this class.');
  end if;

  insert into notifications(student_id, kind, title, body)
  values (s.id, 'marked', 'Attendance marked: Present',
          v_dept || ' - ' || _type_label(cs.session_type) || ' - ' || to_char(cs.session_date, 'DD Mon YYYY')
          || coalesce(' - ' || cs.topic, ''));

  return jsonb_build_object('ok', true, 'message', 'Attendance marked: PRESENT',
    'detail', v_dept || ' | ' || _type_label(cs.session_type) || ' | ' || to_char(cs.session_date, 'DD Mon YYYY'),
    'time', to_char(now() at time zone 'Asia/Kolkata', 'HH24:MI:SS'));
end $$;

-- Shortage list for one department + batch (all closed sessions so far)
create or replace function public.shortage_list(p_department_id bigint, p_batch_id bigint)
returns table(student_id bigint, roll_no text, full_name text, category text,
              present bigint, total bigint, pct numeric, threshold numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'Not authorised'; end if;
  return query
  with sess as (
    select cs.id, _type_category(cs.session_type) as cat
      from class_sessions cs
     where cs.department_id = p_department_id and cs.batch_id = p_batch_id and cs.status = 'closed'
  ), tot as (select cat, count(*) as n from sess group by cat),
  pres as (
    select a.student_id, se.cat, count(*) as n
      from attendance a join sess se on se.id = a.session_id
     where a.status = 'present' group by a.student_id, se.cat
  )
  select st.id, st.roll_no, st.full_name, t.cat, coalesce(pr.n,0), t.n,
         round(100.0 * coalesce(pr.n,0) / t.n, 1),
         case when t.cat = 'practical' then d.practical_threshold else d.theory_threshold end
    from students st
    cross join tot t
    join departments d on d.id = p_department_id
    left join pres pr on pr.student_id = st.id and pr.cat = t.cat
   where st.batch_id = p_batch_id and st.status = 'active'
     and 100.0 * coalesce(pr.n,0) / t.n < case when t.cat = 'practical' then d.practical_threshold else d.theory_threshold end
   order by st.roll_no, t.cat;
end $$;

create or replace function public.send_shortage_alerts(p_department_id bigint, p_batch_id bigint) returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0; v_min int; v_dept text;
begin
  if not is_staff() then raise exception 'Not authorised'; end if;
  select coalesce((value)::text::int, 5) into v_min from app_settings where key = 'min_sessions_for_alert';
  select name into v_dept from departments where id = p_department_id;
  for r in select * from shortage_list(p_department_id, p_batch_id) loop
    continue when r.total < coalesce(v_min, 5);
    -- at most one alert per student / department / category every 7 days
    continue when exists(select 1 from notifications n where n.student_id = r.student_id and n.kind = 'shortage'
                         and n.title like '%' || v_dept || '%' and n.body like '%' || initcap(r.category) || '%'
                         and n.created_at > now() - interval '7 days');
    insert into notifications(student_id, kind, title, body)
    values (r.student_id, 'shortage', 'Attendance shortage - ' || v_dept,
            initcap(r.category) || ' attendance is ' || r.pct || '% (' || r.present || '/' || r.total
            || '). Required: ' || r.threshold || '%. Please attend regularly.');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function public.close_session(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cs class_sessions; v_p int; v_a int; v_alerts int;
begin
  perform _require_staff();
  select * into cs from class_sessions where id = p_session for update;
  if not found then raise exception 'Session not found'; end if;
  if cs.status = 'open' then
    insert into attendance(session_id, student_id, status, method)
    select cs.id, st.id, 'absent', 'auto_absent' from students st
     where st.batch_id = cs.batch_id and st.status = 'active'
    on conflict (session_id, student_id) do nothing;
    update class_sessions set status = 'closed', closed_at = now() where id = cs.id;
  end if;
  v_alerts := send_shortage_alerts(cs.department_id, cs.batch_id);
  select count(*) filter (where status='present'), count(*) filter (where status='absent')
    into v_p, v_a from attendance where session_id = cs.id;
  return jsonb_build_object('present', v_p, 'absent', v_a, 'alerts', v_alerts);
end $$;

-- Manual correction / alternative entry - ALWAYS audited
create or replace function public.correct_attendance(p_session uuid, p_student bigint, p_status text,
                                                     p_method text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare me staff; old attendance; cs class_sessions; v_dept text;
begin
  me := _require_staff();
  if coalesce(trim(p_reason),'') = '' then raise exception 'A reason is required for every correction'; end if;
  if p_status not in ('present','absent') then raise exception 'Invalid status'; end if;
  if p_method not in ('manual','alternative') then raise exception 'Invalid method'; end if;
  select * into cs from class_sessions where id = p_session;
  if not found then raise exception 'Session not found'; end if;
  if not exists(select 1 from students where id = p_student and batch_id = cs.batch_id) then
    raise exception 'Student is not in this batch';
  end if;

  select * into old from attendance where session_id = p_session and student_id = p_student;
  insert into attendance(session_id, student_id, status, method, marked_by, note)
  values (p_session, p_student, p_status, p_method, auth.uid(), trim(p_reason))
  on conflict (session_id, student_id) do update
     set status = excluded.status, method = excluded.method, marked_by = excluded.marked_by,
         note = excluded.note, marked_at = now();

  insert into attendance_audit(session_id, student_id, old_status, new_status, old_method, new_method,
                               reason, changed_by, changed_by_name)
  values (p_session, p_student, old.status, p_status, old.method, p_method, trim(p_reason), auth.uid(), me.full_name);

  if old.status is distinct from p_status then
    select name into v_dept from departments where id = cs.department_id;
    insert into notifications(student_id, kind, title, body)
    values (p_student, 'correction', 'Attendance updated: ' || initcap(p_status),
            v_dept || ' - ' || _type_label(cs.session_type) || ' - ' || to_char(cs.session_date, 'DD Mon YYYY')
            || '. Reason: ' || trim(p_reason));
  end if;
end $$;

-- ---------------------------------------------------------------------
--  STUDENT MANAGEMENT (staff)
-- ---------------------------------------------------------------------

-- rows: [{"roll_no":"..","full_name":"..","mobile":"..","email":".."}, ...]
create or replace function public.import_students(p_batch_id bigint, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; v_ins int := 0; v_upd int := 0; v_skip int := 0; v_exists boolean;
begin
  perform _require_staff();
  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(trim(r->>'roll_no'),'') = '' or coalesce(trim(r->>'full_name'),'') = '' then
      v_skip := v_skip + 1; continue;
    end if;
    v_exists := exists(select 1 from students where batch_id = p_batch_id and lower(trim(roll_no)) = lower(trim(r->>'roll_no')));
    if v_exists then
      update students set full_name = trim(r->>'full_name'),
             mobile = coalesce(nullif(trim(r->>'mobile'),''), mobile),
             email  = coalesce(nullif(lower(trim(r->>'email')),''), email)
       where batch_id = p_batch_id and lower(trim(roll_no)) = lower(trim(r->>'roll_no'));
      v_upd := v_upd + 1;
    else
      insert into students(batch_id, roll_no, full_name, mobile, email)
      values (p_batch_id, trim(r->>'roll_no'), trim(r->>'full_name'),
              nullif(trim(r->>'mobile'),''), nullif(lower(trim(r->>'email')),''));
      v_ins := v_ins + 1;
    end if;
  end loop;
  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'skipped', v_skip);
end $$;

create or replace function public.students_overview(p_batch_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _require_staff();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'roll_no', s.roll_no, 'full_name', s.full_name, 'mobile', s.mobile, 'email', s.email,
      'status', s.status,
      'registered', exists(select 1 from student_auth a where a.student_id = s.id),
      'device', (select d.label from devices d where d.student_id = s.id and d.status = 'active' limit 1),
      'pending_device', exists(select 1 from devices d where d.student_id = s.id and d.status = 'pending'))
      order by s.roll_no) from students s where s.batch_id = p_batch_id), '[]'::jsonb);
end $$;

create or replace function public.decide_device(p_device_row bigint, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d devices;
begin
  perform _require_staff();
  select * into d from devices where id = p_device_row and status = 'pending';
  if not found then raise exception 'Request not found'; end if;
  if p_approve then
    if exists(select 1 from devices where device_id = d.device_id and status = 'active') then
      raise exception 'That phone is already registered to another student';
    end if;
    update devices set status = 'revoked', decided_by = auth.uid(), decided_at = now()
     where student_id = d.student_id and status = 'active';
    delete from student_tokens where student_id = d.student_id and device_id <> d.device_id;
    update devices set status = 'active', decided_by = auth.uid(), decided_at = now() where id = d.id;
    insert into notifications(student_id, kind, title, body)
    values (d.student_id, 'info', 'New phone approved', 'Your new phone is now registered for attendance.');
  else
    update devices set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = d.id;
  end if;
end $$;

create or replace function public.pending_devices() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _require_staff();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'requested_at', d.requested_at, 'label', d.label,
      'student_id', s.id, 'roll_no', s.roll_no, 'full_name', s.full_name, 'mobile', s.mobile,
      'batch', b.name,
      'old_device', (select o.label from devices o where o.student_id = s.id and o.status = 'active' limit 1))
      order by d.requested_at)
    from devices d join students s on s.id = d.student_id join batches b on b.id = s.batch_id
   where d.status = 'pending'), '[]'::jsonb);
end $$;

-- Full reset: student must register again (forgot password / lost phone)
create or replace function public.reset_student(p_student bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_staff();
  delete from student_tokens where student_id = p_student;
  delete from student_auth   where student_id = p_student;
  update devices set status = 'revoked', decided_by = auth.uid(), decided_at = now()
   where student_id = p_student and status in ('active','pending');
end $$;

-- ---------------------------------------------------------------------
--  REPORTS (return JSON so large classes are not cut by API row limits)
-- ---------------------------------------------------------------------

create or replace function public.attendance_summary(p_department_id bigint, p_batch_id bigint, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform _require_staff();
  with sess as (
    select id, session_type from class_sessions
     where department_id = p_department_id and batch_id = p_batch_id and status = 'closed'
       and session_date between coalesce(p_from, '1900-01-01') and coalesce(p_to, '2999-12-31')
  )
  select jsonb_build_object(
    'department', (select to_jsonb(d) from departments d where d.id = p_department_id),
    'batch', (select name from batches where id = p_batch_id),
    'types', (select value from app_settings where key = 'session_types'),
    'totals', coalesce((select jsonb_object_agg(session_type, n) from (select session_type, count(*) n from sess group by 1) t), '{}'::jsonb),
    'students', coalesce((select jsonb_agg(jsonb_build_object(
        'id', st.id, 'roll_no', st.roll_no, 'full_name', st.full_name, 'mobile', st.mobile,
        'present', coalesce((select jsonb_object_agg(x.session_type, x.n) from (
             select se.session_type, count(*) n from attendance a join sess se on se.id = a.session_id
              where a.student_id = st.id and a.status = 'present' group by 1) x), '{}'::jsonb))
        order by st.roll_no)
      from students st where st.batch_id = p_batch_id and st.status = 'active'), '[]'::jsonb)
  ) into v;
  return v;
end $$;

-- Day-wise register (P/A matrix) for a date range
create or replace function public.attendance_register(p_department_id bigint, p_batch_id bigint, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform _require_staff();
  with sess as (
    select * from class_sessions
     where department_id = p_department_id and batch_id = p_batch_id
       and session_date between p_from and p_to
  )
  select jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'date', session_date, 'time', to_char(start_time,'HH24:MI'),
                 'type', session_type, 'topic', topic, 'faculty', faculty_name, 'status', status)
                 order by session_date, start_time) from sess), '[]'::jsonb),
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', st.id, 'roll_no', st.roll_no, 'full_name', st.full_name,
                 'marks', coalesce((select jsonb_object_agg(a.session_id, case when a.status='present' then 'P' else 'A' end
                                    || case when a.method in ('manual','alternative') then '*' else '' end)
                                    from attendance a join sess se on se.id = a.session_id where a.student_id = st.id), '{}'::jsonb))
                 order by st.roll_no)
               from students st where st.batch_id = p_batch_id and st.status = 'active'), '[]'::jsonb)
  ) into v;
  return v;
end $$;

create or replace function public.session_roster(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cs class_sessions;
begin
  perform _require_staff();
  select * into cs from class_sessions where id = p_session;
  return jsonb_build_object(
    'session', jsonb_build_object('id', cs.id, 'status', cs.status, 'type', cs.session_type, 'date', cs.session_date, 'topic', cs.topic),
    'students', coalesce((select jsonb_agg(jsonb_build_object(
        'id', st.id, 'roll_no', st.roll_no, 'full_name', st.full_name,
        'status', a.status, 'method', a.method, 'marked_at', a.marked_at, 'note', a.note)
        order by st.roll_no)
      from students st left join attendance a on a.student_id = st.id and a.session_id = cs.id
     where st.batch_id = cs.batch_id and st.status = 'active'), '[]'::jsonb));
end $$;

-- Student's own views
create or replace function public.student_attendance(p_token text, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s students;
begin
  s := _student_from_token(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'date', cs.session_date, 'time', to_char(cs.start_time,'HH24:MI'), 'type', cs.session_type,
      'type_label', _type_label(cs.session_type), 'department', d.name, 'topic', cs.topic,
      'status', coalesce(a.status, case when cs.status = 'open' then 'open' else 'absent' end))
      order by cs.session_date desc, cs.start_time desc)
    from class_sessions cs
    join departments d on d.id = cs.department_id
    left join attendance a on a.session_id = cs.id and a.student_id = s.id
   where cs.batch_id = s.batch_id and cs.session_date between p_from and p_to), '[]'::jsonb);
end $$;

create or replace function public.student_summary(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s students;
begin
  s := _student_from_token(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'department', d.name, 'theory_threshold', d.theory_threshold, 'practical_threshold', d.practical_threshold,
      'rows', (select jsonb_agg(jsonb_build_object('type', x.session_type, 'label', _type_label(x.session_type),
                 'category', _type_category(x.session_type), 'total', x.total, 'present', x.present))
               from (select cs.session_type, count(*) total,
                            count(*) filter (where a.status = 'present') present
                       from class_sessions cs
                       left join attendance a on a.session_id = cs.id and a.student_id = s.id
                      where cs.batch_id = s.batch_id and cs.department_id = d.id and cs.status = 'closed'
                      group by cs.session_type) x))
      order by d.name)
    from departments d
   where exists(select 1 from class_sessions c where c.department_id = d.id and c.batch_id = s.batch_id and c.status = 'closed')),
   '[]'::jsonb);
end $$;

create or replace function public.student_notifications(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s students; v jsonb;
begin
  s := _student_from_token(p_token);
  select coalesce(jsonb_agg(to_jsonb(n) - 'student_id' order by n.created_at desc), '[]'::jsonb) into v
    from (select * from notifications where student_id = s.id order by created_at desc limit 100) n;
  return v;
end $$;

create or replace function public.student_mark_read(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare s students;
begin
  s := _student_from_token(p_token);
  update notifications set is_read = true where student_id = s.id and not is_read;
end $$;

-- ---------------------------------------------------------------------
--  ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

alter table public.departments      enable row level security;
alter table public.batches          enable row level security;
alter table public.staff            enable row level security;
alter table public.students         enable row level security;
alter table public.student_auth     enable row level security;
alter table public.student_tokens   enable row level security;
alter table public.devices          enable row level security;
alter table public.app_settings     enable row level security;
alter table public.class_sessions   enable row level security;
alter table public.attendance       enable row level security;
alter table public.attendance_audit enable row level security;
alter table public.notifications    enable row level security;

-- Read access for active staff
create policy staff_read_departments on public.departments      for select to authenticated using (is_staff());
create policy staff_read_batches     on public.batches          for select to authenticated using (is_staff());
create policy staff_read_staff       on public.staff            for select to authenticated using (is_staff() or user_id = auth.uid());
create policy staff_read_students    on public.students         for select to authenticated using (is_staff());
create policy staff_read_devices     on public.devices          for select to authenticated using (is_staff());
create policy staff_read_settings    on public.app_settings     for select to authenticated using (is_staff());
create policy staff_read_sessions    on public.class_sessions   for select to authenticated using (is_staff());
create policy staff_read_attendance  on public.attendance       for select to authenticated using (is_staff());
create policy staff_read_audit       on public.attendance_audit for select to authenticated using (is_staff());

-- Admin manages departments, batches, settings
create policy admin_write_departments on public.departments  for all to authenticated using (is_admin()) with check (is_admin());
create policy admin_write_batches     on public.batches      for all to authenticated using (is_admin()) with check (is_admin());
create policy admin_write_settings    on public.app_settings for all to authenticated using (is_admin()) with check (is_admin());

-- Staff edit student details (name / mobile / email / status)
create policy staff_update_students on public.students for update to authenticated using (is_staff()) with check (is_staff());
create policy staff_insert_students on public.students for insert to authenticated with check (is_staff());

-- No direct insert/update/delete on attendance, audit, tokens, auth, notifications:
-- every change goes through the audited functions above.

-- Function permissions: student functions may be called with the public (anon) key
revoke execute on all functions in schema public from public;
revoke execute on all functions in schema public from anon, authenticated;
grant execute on function public.server_time()                                     to anon, authenticated;
grant execute on function public.public_departments()                              to anon, authenticated;
grant execute on function public.public_batches()                                  to anon, authenticated;
grant execute on function public.student_register(bigint,text,text,text,text,text) to anon, authenticated;
grant execute on function public.student_login(text,text,text,text)                to anon, authenticated;
grant execute on function public.student_logout(text)                              to anon, authenticated;
grant execute on function public.student_me(text)                                  to anon, authenticated;
grant execute on function public.student_change_password(text,text,text)           to anon, authenticated;
grant execute on function public.mark_attendance(text,text)                        to anon, authenticated;
grant execute on function public.student_attendance(text,date,date)                to anon, authenticated;
grant execute on function public.student_summary(text)                             to anon, authenticated;
grant execute on function public.student_notifications(text)                       to anon, authenticated;
grant execute on function public.student_mark_read(text)                           to anon, authenticated;

grant execute on function public.is_staff()                                        to authenticated;
grant execute on function public.is_admin()                                        to authenticated;
grant execute on function public.register_staff(text,text,bigint)                  to authenticated;
grant execute on function public.admin_update_staff(uuid,text,text,bigint)         to authenticated;
grant execute on function public.start_session(bigint,bigint,text,text,date)       to authenticated;
grant execute on function public.close_session(uuid)                               to authenticated;
grant execute on function public.correct_attendance(uuid,bigint,text,text,text)    to authenticated;
grant execute on function public.import_students(bigint,jsonb)                     to authenticated;
grant execute on function public.students_overview(bigint)                         to authenticated;
grant execute on function public.decide_device(bigint,boolean)                     to authenticated;
grant execute on function public.pending_devices()                                 to authenticated;
grant execute on function public.reset_student(bigint)                             to authenticated;
grant execute on function public.shortage_list(bigint,bigint)                      to authenticated;
grant execute on function public.send_shortage_alerts(bigint,bigint)               to authenticated;
grant execute on function public.attendance_summary(bigint,bigint,date,date)       to authenticated;
grant execute on function public.attendance_register(bigint,bigint,date,date)      to authenticated;
grant execute on function public.session_roster(uuid)                              to authenticated;

-- Internal helpers (names starting with _) run only inside the functions above.

-- Done.
