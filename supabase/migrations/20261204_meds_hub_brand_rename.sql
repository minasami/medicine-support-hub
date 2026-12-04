-- MedS Hub rename: update brand attribution rows in databases where the
-- original seed migrations already ran with the old "Medicine Support Hub"
-- name. Editing the historical migrations only fixes fresh installs.

do $$
declare
  t text;
begin
  foreach t in array array[
    'medicine_company_profiles',
    'medicine_product_company_relationships',
    'medicine_manufacturer_profiles_generated'
  ]
  loop
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = t
        and column_name = 'source_name'
    ) then
      execute format(
        'update public.%I set source_name = %L where source_name = %L',
        t, 'MedS Hub canonical encyclopedia', 'Medicine Support Hub canonical encyclopedia'
      );
    end if;
  end loop;
end $$;

update public.platform_settings
set value = to_jsonb('MedS Hub'::text)
where setting_key = 'identity.platform_name'
  and value = to_jsonb('Medicine Support Hub'::text);
