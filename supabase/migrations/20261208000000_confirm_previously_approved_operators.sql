-- Apply the approval policy to operators approved before the previous migration.
update auth.users u
set email_confirmed_at = now()
from public.profiles p
where p.id = u.id
  and p.role = 'branch_operator'
  and p.approval_status = 'approved'
  and p.is_active
  and u.email is not null
  and u.email_confirmed_at is null;
