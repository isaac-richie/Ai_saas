-- Until now anyone, signed in or not, could list every creator's file names in the elements and
-- renders buckets. Each creator can now list only their own folder.
--
-- Both buckets stay public: a link to a file opens without any of these rules, so shared videos,
-- pictures and exports keep working. Safe to run twice.

drop policy if exists "Elements read access" on storage.objects;
create policy "Elements read access"
on storage.objects for select
to authenticated
using (
  bucket_id = 'elements'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Renders read access" on storage.objects;
create policy "Renders read access"
on storage.objects for select
to authenticated
using (
  bucket_id = 'renders'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
