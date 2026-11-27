-- Additive only; never switch the selected provider or rewrite existing jobs.
insert into provider_configs(provider_id,display_name,config,enabled) values
  ('tiangang','天罡智算','{"apiStyle":"doubao-native","models":["doubao-seedance-2-5-260628"]}',true)
on conflict(provider_id) do nothing;

insert into provider_routes(id,provider_id,capability,base_url_env,api_key_env,priority) values
  ('tiangang-video','tiangang','video','TIANGANG_API_BASE_URL','TIANGANG_API_KEY',30)
on conflict(id) do nothing;
