-- Invented policies for a load test. Only for the temporary copy of load.sh.
begin;
create temp table s as select n, uuidv7() pid, uuidv7() qid,
 (array['Harbour','Juniper','Marigold','Copper','Orchard','Mill','Summit','Alder','Ferris','Riverside'])[1+n%10]||' '||(array['Lane','Court','Street','Yard','Bridge','Green','Hill'])[1+n%7]||' '||(array['Books','Deli','Repairs','Bakery','Studio','Offices','Toys','Works','Grill','Florist','Tools'])[1+n%11]||' '||n as name,
 now()-interval '200 days'+n*(interval '200 days' / :rows) as at from generate_series(1, :rows) n;
insert into quote(id,business_name,business_type,insured_value,annual_premium,loading_threshold,minimum_premium,rate_per_thousand,loading_factor,loading_applied,minimum_applied,start_date,valid_until,created_by_id,created_by_name,created_at,version,policy_id,policy_number)
 select qid,name,'RETAIL_SHOP',300000,630,500000,150,2.10,1.10,false,false,at::date,at::date+30,'agent-a','Agent A',at,1,pid,'NC-'||lpad(n::text,6,'0') from s;
insert into policy select pid,'NC-'||lpad(n::text,6,'0'),qid,name,'RETAIL_SHOP',at::date,at::date+364,null,at,0 from s;
insert into policy_version(id,policy_id,number,insured_value,annual_premium,loading_threshold,minimum_premium,rate_per_thousand,loading_factor,loading_applied,minimum_applied,effective_from) select uuidv7(),pid,1,300000,630,500000,150,2.10,1.10,false,false,at::date from s;
insert into premium_movement select uuidv7(),pid,1,'ISSUE',at::date,630,'Issued from quote '||qid,'agent-a','Agent A',at from s;
select setval('policy_number_seq', :rows);
commit;
vacuum analyze;
