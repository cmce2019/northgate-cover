# Stories

Commits use these IDs, and tests the ones of the requirements. The criteria of R01 to R07, NFR1 and NFR2 are in [`spec.md`](spec.md#acceptance-criteria).

A story has a file, `stories/<ID>.md`, only while it is built. Its own criteria have IDs such as `S13_AC2`, which some commits name. These files are not in this branch.

## Built

- **E01** Walking skeleton
- **E02** One error format
- **E03** Exact premiums
- **E04** The API accepts only verified agents
- **E05** CI verifies every change
- **E12** Bad code cannot be merged
- **E15** Checks survive a taken port
- **E16** Checks survive a database restart
- **E17** Test databases answer before use
- **E18** Login server
- **E19** Agents log in
- **E25** A policy is read at one moment
- **E26** The page says when it is development
- **E29** An API without login keys answers in 5 seconds
- **E30** Registry limits do not break a run
- **E31** A refused download ends the checks
- **E33** A slow login server refuses no request
- **E36** A slow login fails no page test
- **S01** Create a quote
- **S02** Issue a policy
- **S03** Endorse a policy
- **S04** Cancel a policy
- **S05** See the history
- **S06** Search policies
- **S07** Review quotes
- **S08** README
- **S09** Demo data
- **S11** Two agents on one policy
- **S12** Undo a scheduled endorsement
- **S13** Every wait has a limit
- **S14** One log line per request
- **S15** Follow a change through its transactions
- **S16** The backend cannot change the history
- **S17** Readable names and reasons
- **S18** Professional interface
- **S19** Sort the lists
- **S20** Migrations in one folder
- **S21** One project per layer
- **S22** Pages like the mockups
- **S23** Preview the money
- **S24** Fast lists with many policies
- **S25** Message after a change
- **S26** One place to start a quote
- **S28** Why a policy change was not saved
- **S29** Errors on quote pages
- **S31** Which quotes can still be issued
- **S36** API version in one place
- **S37** Clear folders, one project for Java tests
- **S39** Amounts formatted while typing
- **S40** Architecture corrections
- **S41** One folder pattern for quotes and policies
- **S42** Policy page divided by function
- **S43** Java unit tests fail on wrong logic
- **S45** Page unit tests fail on wrong logic
- **S46** Sonar style findings
- **S47** Sonar reads the workflow and `run.sh`
- **S49** A cancelled statement is answered like other waits
- **S51** README shows gaps and the current page
- **S52** Page tests leave nothing behind
- **S55** Shared checks of texts and dates
- **S60** One factory for new policies
- **S61** API logs in one file
- **S63** Page unit tests in the tests folder
- **E14** SonarQube Cloud
- **S44** Sonar findings

## Built, in the branch `extras`

- **E06** Kubernetes
- **E08** CI publishes tested images
- **E09** Argo CD runs the version in Git
- **E10** Terraform for AKS
- **E13** Backend on Azure. Its login part, another login provider with settings only, is also in this branch
- **E20** Terraform for the Azure backend
- **E21** Login on Kubernetes
- **E22** Development runs what was merged
- **E23** Production runs only `release`
- **E27** README of the environments
- **E28** Production gets the tested version
- **E34** A merge reaches AKS by itself
- **E35** Production backend on AKS
- **S48** Checks pass with the Docker version of GitHub
- **S50** `aks.sh` reports exactly what it did
- **S53** READMEs show each environment
- **S62** Search AKS logs in Azure
- **S64** Our additions in one folder
- **S65** Stable test of AKS logs

## Not built

What is missing without them: [What stays out](spec.md#what-stays-out). For E11 and E24, what did run on AKS: [What was seen](https://github.com/cmce2019/northgate-cover/tree/extras/extras#what-was-seen).

- **E07** Failures and vulnerable dependencies
- **E11** Application on AKS
- **E24** Development and production on AKS
- **S10** Behaviour with many users
- **S27** No repeated code
- **S30** Second person for large policy changes
- **S32** Find quotes and policies by customer names
- **S33** Another tab does not cancel `Log out`
- **S34** `Log out` is finished after a reload or a closed tab
- **S35** `Log out` when the session has ended
- **S38** Clearer names and code
