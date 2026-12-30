# Answers

Write each answer under the block with the same id. Decision first, then reasoning. Do not copy the scenario back; use its figures and constraints.

---

## Q01
*About 200 words.*

As the Lead Software Engineer, my first diagnosis is that the only index, on customer_id makes SQL Server read and sort every order a customer has. That fits why only large customers are slow, but not why it started Monday. My main guess there is a changed execution plan. I would share this with the team and assign the work so all three developers can start at the same time. The first developer would contact the dba team, copying me so I can step in if there is a blocker or no quick answer. Together they would use Query Store to compare the plans from before and after Monday, see whether the search is waiting for other queries, and restore the old plan if it was faster. The second would test an index on customer_id, created_at DESC that includes status, coordinating with QA team, if there is a stress-test env with realistic data, measuring write cost and rollback. The third would use existing logs to compare backend and database time. I would review results with the team Wednesday and give the release manager a clear recommendation with risks and rollback. I would postpone pagination and data cleanup because they need more agreement and work, and discard new hardware, caching and partitioning for now because nothing shows they address the cause. I would change the plan if the backend takes most of the time, the execution plan did not change, or the index lows writes (inserts and updates) too much.

---

## Q02
*Write the message itself, 120-200 words.*

Dear Director, 
Since 14:10 about 35% of uploads to the document service have been failing. About 900 field employees use it, and Friday's 17:00 payroll run depends on their documents. Payroll is not delayed now, but it is at risk if this continues. We think the service has reached a storage limit, but this is not confirmed. We expect to know within one hour. If we are right, I can change a setting myself, which takes about one more hour, so the best case is normal uploads in about two hours. If that does not work, we need extra storage from infrastructure, which normally takes one business day. Please ask them to prioritise our request now, so we lose no time. If the cause is different, I will send a new estimate. Meanwhile, staff should keep copies of any document that fails to upload. I will update you in one hour, even if nothing has changed. 
Regards, TL

---

## Q03
*About 250 words.*

I would choose a modular monolith: one backend, at least two instances, one relational database with automatic failover, and a separate worker for documents. I would use an AI harness (shared rules and automatic checks for AI-written code) to enforce module boundaries. I would keep pricing rules and document templates as versioned data, so most weekly changes should need no deployment. Because 99.9% allows us about 43 minutes of downtime monthly, I would release gradually, with tested rollback. I would version our APIs and rate-limit them per partner. We give up independent release and scaling, and one fault can affect all 15 APIs. I discard microservices because AI speeds up writing code, not operating it, serverless functions because they scatter shared rules, and an unstructured monolith because weekly changes would break stable areas. I would extract a module if its load differs sharply, a partner requires isolation or a second team arrives. I'm assuming moderate load.

---

## Q04
*About 200-250 words.*

The discount rules hurt us most. They change twice a month, live in both Java and TypeScript, and caused three production defects. I think the likely cause is that the two copies drifted apart, but I haven't confirmed it, so I would first have one developer check those three defects against the code history. Meanwhile, I would have a second developer write tests that record current results, then move the rules into a DiscountCalculator, a plain Java class with no Spring or jpa, so we make and test each rule change in one place. A third adds a quote endpoint, which returns the price without saving the order. The fourth makes Angular display that price and deletes its own calculation. I would ask QA and the business to approve the example cases. I would recommend that the release manager ship behind a switch, only after old and new totals match on real orders, including our largest customers, and after we have tested rollback. I would leave two violations on purpose: OrderService still coordinates the whole order flow and uses jpa entities directly, because extra interfaces and mapping add work without preventing discount defects. I would also keep basic form checks duplicated in Angular for quick feedback, while the API remains the authority. I would change the plan if the defects came from unclear requirements, if the quote call is too slow for the screen, if the app must work offline, or if the business needs to edit rules itself, which would justify storing them as data. I would soon check one more thing: whether the external HTTP calls run inside the database transaction, which could hold connections during slow responses. Splitting the rest of both classes can wait.

---

## Q05
*About 250 words.*

The 34 points will not fit in 8 days, so the team commits to one piece: a supplier uploads one mandatory PDF. The team sizes it today, and other work drops out. The product owner is asked first what missing the date costs, then which document is mandatory and who approves it. Approval screens and other file types wait; staff approve by hand. Done means a PDF up to 10 MB (proposed) shows "in review", bad files get a clear message, failed uploads can be retried, and files stay private and locked until scanned. No scanner by day 2 means a demo. The sponsor should hear today that the review will show this piece, not the whole feature. If the work turns out bigger, the team cuts scope first and only asks for a paid, voluntary weekend if the date cannot move. Nothing goes live until the rollback has been tested.

---

## Q06
*About 200-250 words.*

As the Lead Software Engineer, my first diagnosis is that requests are waiting rather than computing, because threads climb while CPU stays under 40%. My main guess is the partner API, which arrived with the release two weeks ago. If every request calls it, each instance needs about 50 threads at 250 ms but 800 at 4 seconds, and Tomcat allows 200 by default. That would explain why it only breaks at peak, but I have not confirmed it. I would share this with the team and start everyone at once. The first developer would compare partner response times with our p95 during past incidents. The second would capture thread dumps at the next peak, which show what each thread is waiting for. The third would add short timeouts and a limit on simultaneous partner calls. The fourth would build a switch to turn the integration off and agree with the business what users see without it. The fifth would load-test this with QA against a slow partner and rehearse the rollback. I would recommend releasing only that containment once it passes, keeping the regulatory change live. I would postpone an async redesign because it is too much change for 10 days, and discard more instances or bigger pools for now because they only hide the wait. I would change the plan if threads are waiting on the database or the mapping layer, or if the regulatory change depends on the partner.

---

## Q07
*Write the message itself, 120-200 words.*

Hey guys, fair point, the code is painful and the upgrade is overdue. But not three weeks before the client release: it touches almost every screen and leaves no real time to test. So here's the deal: everyone drops their two worst spots in the code here by Friday, and small fixes are fine in files already being changed. One volunteer gets two days to try the upgrade on a throwaway branch and see what breaks. The upgrade then gets a guaranteed slot in the first sprint after release, and the state library gets decided after that. If the current version has a security hole or anything that blocks the release, shout now, because that changes the plan. Who wants the two days?

---

## Q08
*About 200-250 words.*

I would pick one small store per domain (orders, notifications) using ngrx signalstore, a light library where screens read shared values that update on their own. I'm assuming Angular 17 or later. The stale data is a fact, but the cause is still a guess: I suspect several services each keep their own copy of the same order. So my first step is to trace one real case, because a new library alone won't fix duplicated data. I would keep the rules simple: each piece of data has one owner, only the store changes it, filters and the selected order id go in the URL, and saves and server push update the same store. I would give the orders store and push to the senior dev, and have the junior move filters and selection to the URL. We give up the full action history of classic ngrx, which I rule out because it's too much code for two people. I also rule out the current services because nothing stops duplicate copies across our 40 screens. My recommendation to the release manager is to ship one screen at a time, with a tested rollback. I would change the plan if the trace points to the backend, we pass five devs, or audit, undo or offline work comes up.

---

## Q09
*About 250-300 words.*

I would move the monolith to the cloud almost as it is, keep SQL Server as the engine, and improve the structure afterwards. We don't know the causes of the incidents, the SQL Server version or the data size, so I'm assuming a compatible managed SQL Server exists. In months 1 and 2, I would have two developers map the six integrations and the stored procedures in use, four write automated tests that record current behavior in critical flows and the two unstable modules, and two build the cloud environment and deployment pipeline. In months 3 to 5, we fix the main incident causes in place and put the integrations behind stable addresses, so we can move them one by one. In months 6 to 8, we move the application and database together, because splitting them would add network delay to every query. We copy data continuously and rehearse the cutover with full volume until it fits in one hour, leaving one hour for rollback. The point of no return is when the cloud database accepts writes that the old one no longer receives. Copying changes back for two weeks delays that point, but we must test this first. After cutover, I would give the module that changes monthly a clear boundary inside the monolith, and make it a separate service only if independent releases justify it. I discard a full rewrite, microservices, a new database engine and moving all 400 procedures to Java: each adds risk that eight developers without tests cannot absorb in 12 months. I would change the plan if a rehearsal exceeds the window, if the managed database lacks a feature we need (we would use virtual machines instead), if an integration cannot move, or if incidents prove to come from infrastructure. Splitting modules can wait until our cloud system is stable.

---

## Q10
*About 200-250 words.*

I'd store the events in our existing sql server, in one table with fixed columns (customer_id, occurred_at, event_id, event_type) and a json column for the attributes that vary. I'd start the clustered index, which sets the physical order of rows, with customer_id and occurred_at, so the last 50 events are one short read. Twenty million events a month average only about 8 writes per second, or about 20 GB a month if I assume 1 KB each. The nightly report stays a normal join. We give up easy horizontal scaling and database checks on the attributes, and the events share capacity with our main workload. I discard Cosmos DB, though it suits the timeline read and would probably fit our budget: the report would need a copy of the data, and we would run a second, unfamiliar system. I also discard one table per type because each timeline read would combine thirty tables. I haven't checked server capacity or exact cost, so my first step is a load test with a year of data, including our largest customers. I would reopen the decision with ten times the volume, multi-region writes, or a test that slows the main workload.

---

## Q11
*About 250-300 words.*

I'd let compliance lead, because we cannot recreate lost evidence, but only for what disputes need. We don't know the auditor's legal basis, average payload size or current p95. I'm assuming that the rule requires provable evidence, not raw copies, and I'd first ask the compliance and privacy officers to confirm this in writing. For every call, I'd keep a small record: time, caller, endpoint, status, body hash and correlation ID. I'd keep full bodies only for endpoints that can cause disputes, with unneeded fields removed, national IDs replaced by keyed tokens, and names encrypted. In Spring Boot, I'd use a servlet filter that writes the record and the compressed, encrypted body to a persistent disk before replying. A background worker batches both into write-once object storage, with a cold tier and deletion after seven years. A reconciliation job reports gaps. If the disk is unavailable, dispute endpoints reject calls, if the product owner approves. This keeps remote writes off the request path and avoids costly indexed storage. I discard raw bodies in the logging platform (costly, spreads personal data), synchronous remote writes (latency depends on storage), memory-only async logging (a crash loses evidence) and sampling (leaves gaps). I'd have a backend developer build the filter, the platform team price storage from measured sizes, and QA test peak load, 2 MB bodies and crashes. I'd recommend that the release manager hold the release until those tests and a rollback pass. If a legal rule demands exact copies, we would need full encrypted bodies and a larger budget. If the latency test fails, I'd move capture to the gateway.

---

## Q12
*About 250 words.*

The two requests conflict less than they seem: sales needs speed, compliance needs control above 50,000. The three-day cycle is reported, the 15% loss is our estimate, and we do not know where the time goes. I'd first spend two days pulling order timestamps, amounts and lost-deal reasons, because I suspect that most of the delay is idle waiting. Then I'd agree on one rule with sales, compliance and the product owner. The requirement I'd write: orders up to 50,000 that pass budget and supplier checks are approved automatically; orders above it need two different approvers, neither being the requester, working in parallel, with reminders, delegates and escalation after four working hours. Non-functional requirements: 95% of orders decided the same working day, a tamper-proof audit log, server-side permission checks, a threshold we can change without a release, and detection of orders split to stay under the limit. Two developers build the rules, two build approvals and notifications, one builds audit and metrics, and QA tests limits and rollback, with a pilot in week three. I discard the checkbox because it bypasses control without accountability. Removing all approval breaks the compliance rule, and a generic workflow engine does not fit in three weeks. I'd recommend a gradual release behind a switch, only once compliance signs off and rollback is tested. I'd change the plan if compliance requires human approval below 50,000, or if the delay sits outside approval. Dashboards can wait.

---

## Q13
*Write the note itself, 120-200 words.*

Approval is needed to move the second partner's go-live by two weeks. The last three releases caused four integration defects and about 120 support hours, or 40 hours per release. In those two weeks, two developers would spend about 80 hours adding contract tests (automatic checks that systems exchange data in the agreed format) and a pipeline gate that blocks any release that fails them. If the tests stop most such defects, the work pays for itself in two to three releases. Without them, one defect could hit two partners at once. Two points are unconfirmed: how many of the four defects the tests would have caught, and what the delay costs the business. A contract penalty or major lost revenue would change the recommendation. If the original date stands, the team would limit traffic and test a way to disconnect the partner, and the risk would need to be accepted in writing.

---

## Q14
*About 200 words.*

My main guess is that each message replaces the whole array, so without trackBy (which tells Angular which row is which) all 800 rows are rebuilt every 2 seconds. First, I'd have a Developer spend an hour recording a production build in Chrome Performance and Angular DevTools, on a mid-range laptop with 800 orders, to separate script, DOM and layout time. Meanwhile, I'd have the other Developer add trackBy by order id, a safe change either way, and check whether the pipe is impure, meaning it runs on every check. If so, we replace it with one shared per-minute timer. I'd recommend shipping on Friday only if a repeat recording shows no freeze and we have tested the rollback, ideally a flag disabling live updates. If layout or message parsing dominates, I'd move virtual scrolling (rendering only visible rows) or smaller messages up. Otherwise, OnPush and virtual scrolling can wait, and I'd discard a rewrite.

---

## Q15
*About 250 words.*

Avoiding duplication (DRY) is in tension with loose coupling and cohesion: 120 mixed helpers give four services one shared reason to change. The outage cause is unconfirmed. Maven packages the library into each service, so a change alone should not force a joint redeploy. A floating version or a changed shared data format is the likely cause. One backend developer checks that diff and the build files on day one. Two others pin exact versions per service and add a breaking-change check to the build. A fourth maps helper usage. QA tests mixed versions and rollback. The library is frozen until release, except for critical fixes. Duplication is accepted for small, stable helpers, but security and money rules stay shared. The recommendation to the release manager is to ship only if each service deploys and rolls back alone. If a shared database or message format caused the outage, fixing that contract comes first. Splitting the library can wait until after the release.

---

## Q16
*Write the message itself, 120-200 words.*

I recommend approving a larger voluntary trial of AI coding assistants, and not requiring them for all developers yet. We have not been able to confirm the vendor's 40% promise. In our six-week pilot with six people, we submitted 30% more code changes, but the time we spent checking them rose 25%. More changes does not mean finished work reached customers sooner, and our figures do not show whether it did. We traced two defects to AI-written code that nobody had checked. The share of our code covered by automatic tests did not change, so we had no extra safety net. Next, I suggest two or three volunteer teams for three months, with one rule: a person checks all AI-written code before release. I would compare delivery time, defects and cost with today's figures. If delivery is faster and defects do not rise, I would support wider use.
