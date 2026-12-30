select 'policies issued twice from a quote', count(*) from (select quote_id from policy group by 1 having count(*)>1) x;
select 'policies whose versions have gaps', count(*) from (select policy_id from policy_version group by 1 having count(*)<>max(number)) x;
select 'policies with more versions than movements', count(*) from (select p.id from policy p where (select count(*) from policy_version v where v.policy_id=p.id)>(select count(*) from premium_movement m where m.policy_id=p.id)) x;
select 'issued policies without linked quote', count(*) from policy p left join quote q on q.policy_id=p.id and q.id=p.quote_id where q.id is null;
