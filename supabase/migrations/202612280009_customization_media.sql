-- Fixed logical IDs let independent devices edit the same three slots.
alter table logit_private.media drop constraint media_filename_check;
alter table logit_private.media add constraint media_filename_check check (
  case media_id
    when '00000000-0000-4000-8000-000000000001' then filename in ('portrait.png','portrait.jpeg','portrait.webp') and bytes<=2097152
    when '00000000-0000-4000-8000-000000000002' then filename='left.gif' and bytes<=2097152
    when '00000000-0000-4000-8000-000000000003' then filename='right.gif' and bytes<=2097152
    else length(filename) between 5 and 160 and filename !~ '[[:cntrl:]/\\:*?"<>|]' and lower(filename) like '%.pdf'
  end
);
