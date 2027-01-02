# High Availability

!!! warning "EXPERIMENTAL"
    High availability is experimental. It is tested in CI on a k3d cluster
    and in drills on real machines, but it can change without notice, and
    there is no way back short of a backup, a fresh `init` and a restore.
    Try it on a test install first. The Hub's page says so too ("High
    availability is experimental"), and so does the confirmation of
    `./portcullis ha enable`.

With **three or more machines** running Portcullis on
[Kubernetes](kubernetes.md), Portcullis survives the loss of any one of
them: sign-in keeps working, no committed data is lost, and nothing ever
runs with two writers. This page is the operator's guide: what you need, how
to add machines, how to turn HA on, what each failure does and what to do
afterwards. The interfaces are pinned in
[contract §20](../guides/integration-contracts.md#20-high-availability-new-ha).

**High availability itself doesn't run on Docker or rootless Podman**: it
exists only on Kubernetes, and only on a cluster that `./portcullis init`
installed itself. A few changes made for it apply to every install, Docker
and Podman included: the directory-outage handling (a sign-in during an
LLDAP outage gets the "sign-in unavailable" page and nobody is signed out,
[contract §8.1](../guides/integration-contracts.md#the-user-directory-unavailable-new-ha)), Keycloak's LDAP
timeouts (5 s to connect or read, idle pooled connections dropped after
10 s), the Hub's `/healthz` answering JSON (`{"leading":true}`, still 200),
the oauth2-proxy callback's rate limit (core's `oauth2-callback` and the
`/oauth2/` router the Hub adds for each app on an extra domain, both
`rate-limit-auth`) and enroll refusing the reserved name
`portcullis-readiness-none`.

## The model

- **One k3s cluster with embedded etcd.** `./portcullis init --runtime
  kubernetes` (without `--kube-context`) installs k3s on its host with
  embedded etcd from the first boot, plus CloudNativePG (Postgres, one
  instance), LLDAP on Postgres and Vault as a StatefulSet. So turning HA on
  later reinstalls nothing ([Kubernetes → Install](kubernetes.md#install)).
- **Nodes.** Every machine is a k3s **node**. A node's Kubernetes name is its
  **server id** (`^[a-z][a-z0-9-]{0,30}$`; the first node's is `node-1`
  unless `PORTCULLIS_NODE_NAME` says otherwise). Nodes talk to each other
  only over the node mesh **`pcmesh`** (kernel WireGuard, UDP 51830, subnet
  `10.215.0.0/24`, the first node at `10.215.0.1`). etcd, the API server and
  the kubelet listen on the mesh address only.
- **Servers and agents.** A **server** is an etcd member and an API server;
  an **agent** only runs pods. The Hub suggests a server while the cluster has
  fewer than 3 healthy servers, then agents, and never suggests more than 5
  servers. HA needs **at least 3 nodes and 3 servers**: etcd, Vault's raft and
  the session store's Sentinels each need a majority of their voters, and 3
  voters tolerate one failure. 2-node HA is refused.
- **Node classes.** Each node has a class: `small` (below 3.5 GiB of RAM, or
  a Raspberry Pi), `cloud` (a public address answers on it) or `home`. A small
  node is tainted: it runs only quorum pieces (the Sentinels and the third
  Vault voter) and the apps you pin there with *Runs on: Only*. It's the
  cheap third voter.
- **Priorities.** Every pod has a priority class (`portcullis-core` for core,
  then `critical`, `high`, `normal` and `low` for apps), so when a failure
  leaves too little room the lowest-priority apps stop first. The **N−1
  check** shows, before anything fails, whether the cluster could absorb the
  loss of each node. Each app's priority and *Runs on* are on its
  [Availability tab](hub.md#availability-kubernetes).
- **Fencing.** A node that stops answering is **fenced** before anything it
  ran moves: Self Node Remediation resets it through its watchdog, and only
  after its safe time (`T_fence`, 150 s) does Kubernetes move its stateful
  pods and their volumes. A partitioned node fences itself. That is how
  "never two writers" holds through a network split.
- **Replicated storage for core.** In HA, the Hub's, the domains service's
  and the VPN service's volumes live on Longhorn with **3 replicas**, one
  per server at `main`, never two on one node (`portcullis-core-replicated`):
  no single node ever holds a volume's last copy; Postgres keeps a synchronous standby
  (CloudNativePG); Vault and the gates replicate themselves.
- **The front door.** A small service (`domains frontdoor`) holds the main
  domain's DNS credentials and keeps one address per healthy ingress node in
  DNS, removing a dead node's address (DNS failover). In HA it also orders
  the main domain's certificate with its own ACME account
  ([below](#dns-failover)).
- **`nodeadm`** enrols and removes nodes. It alone holds the k3s join token
  ([Security & Hardening → nodeadm](hardening.md#nodeadm-high-availability)).
  On each node, the host service **`portcullis-nodeagent`** applies the mesh
  plan, runs the probes and installs k3s at the join.

## Requirements

- **The first node installed by `init`**, on Linux (amd64 or arm64) with
  systemd ([Kubernetes → Install](kubernetes.md#install)). A cluster named
  with `--kube-context` stays single-node: `nodeadm` runs only where `init`
  installed k3s.
- **Three or more nodes, three of them servers**, close to each other: a
  server needs a round trip of 100 ms or less to every other server, an
  agent 250 ms or less to every server ([Sites](#sites)).
- **Storage nodes:** at least 2 non-small nodes with storage on
  (3 recommended), at the primary site `main`. A storage node needs
  `open-iscsi` with `iscsid` running and the `iscsi_tcp` module,
  `nfs-common`, a Longhorn data path that isn't a ZFS dataset (ext4, btrfs,
  a zvol or a separate disk are fine), and, if `multipathd` is installed, a
  blacklist for Longhorn's devices. `init` installs `open-iscsi` and
  `nfs-common` on the first node after its one confirmation; on later nodes
  install them yourself (the nodeagent's checks name what's missing).
- **Ingress nodes:** at least 1 (2 recommended), nodes whose TCP 80 and 443
  the internet reaches. A home node behind NAT can be an ingress node only if
  your router forwards TCP 443 (and 80) to it and the public probe reaches it.
- **A watchdog on every node** that holds replicated or core pods:
  `/dev/watchdog`. Without one, fencing can't be confirmed there and no
  stateful failover happens from that node. Many VMs have none; `modprobe
  softdog` provides one (load it at boot, e.g. `echo softdog |
  sudo tee /etc/modules-load.d/softdog.conf`).
- **The offsite backup destination** set
  (`./portcullis backup destination set`, [Backups → The backup
  destination](backups.md#the-backup-destination-kubernetes)). HA can't be
  turned on without it.
- **An automated DNS provider** for the main domain, with its credentials in
  `.env` (`DNS_PROVIDER`, [DNS](../setup/dns.md)): in HA the front door
  moves the main domain's addresses and orders its certificate.
- **Kernel WireGuard** (Linux 5.6 or later) and the ports TCP 6443, 2379,
  2380, 10250 and UDP 51830, 51840 free on every node, and `10.215.0.0/24`
  unused there.
- **The AppArmor setting** of [Kubernetes → Troubleshooting](kubernetes.md#postgres-never-starts-apparmor-stacking)
  on every node (`kernel.apparmor_restrict_unprivileged_unconfined` not 1).
- **Memory.** Core pods request their measured usage plus a margin, below
  their limits, and the N−1 check counts requests. A node that takes over
  pods after a failure can therefore run out of memory if they use more than
  they requested (their limits are higher). Keep N−1 green with headroom,
  and watch `PortcullisSmallNodePressure` and the [Usage](hub.md#usage) page.

### Host settings for HA nodes

- **Package updates must not restart k3s on their own.** On Debian and
  Ubuntu, `unattended-upgrades` runs `needrestart`, which restarts services
  whose libraries changed, k3s included. A k3s restart on a server is a
  short API outage, and with fewer than three servers it loses quorum
  ([below](#keep-three-servers)). Either keep k3s out of needrestart's
  automatic restarts, for example:

    ```bash
    # /etc/needrestart/conf.d/portcullis.conf
    $nrconf{override_rc}{qr(^k3s)} = 0;
    ```

    or turn the automatic upgrades off and update one node at a time, by
    hand, while every other server is Ready (`./portcullis ha status`).
    Reboots for a new kernel are planned reboots
    ([Planned reboots](#planned-reboots-and-maintenance)).

## The first node

Install the first node as in [Kubernetes → Install](kubernetes.md#install):

```bash
git clone https://github.com/porelli/portcullis.git && cd portcullis
./portcullis init --runtime kubernetes --domain example.com
```

`init` runs the host checks, names everything it is going to install, asks
once, then brings up `pcmesh`, the pinned k3s and the stack. The first node
is a server at site `main`, an ingress node and (unless it is small) a
storage node. Its class comes from its RAM and `PORTCULLIS_PUBLIC_IPV4`;
`PORTCULLIS_NODE_CLASS=small|home|cloud` sets it. Until HA is on, the
install runs the single-replica chart.

## Adding nodes

Add a node from the Hub (**Settings → Servers → Add a cluster node**, fresh
sign-in) or from the CLI on the first node:

```bash
./portcullis node add n2                       # role, class: the Hub's suggestion; site main
./portcullis node add n4 --role agent --class cloud --site edge --public-endpoint 203.0.113.7:51830
```

Both make a **join code** (`pcj2.…`): single use, valid 15 minutes, shown
once, and never on a command line. The CLI prints the code alone on stdout
and the one-liner and the rest on stderr, so `./portcullis node add n2 >
code` keeps it out of your terminal history. On the new machine run the
one-liner and paste the code when it asks:

```bash
curl -fsSL https://example.com/node/join.sh | sudo sh
```

(or, with the code in a root-owned 0600 file, `sudo sh join.sh --code-file
<path>`). The script checks itself and the nodeagent binary against the
hashes in the code, then the nodeagent proves the code's secret to `nodeadm`,
gets the node's certificate, brings up `pcmesh`, and receives the k3s join
material only once the mesh reaches it and the admission policies include
its addresses (`./portcullis kube params-sync`, which the install host's
`portcullis-kube-params.timer` runs every 30 s: joins wait while it is
down). The Hub follows the enrolment in the progress panel: `enrolled` →
`mesh_ready` → `k3s_joined` → `node_ready` → `storage_ready` → `done`.
Between `mesh_ready` and `k3s_joined` it measures the node's round trips to
every healthy server and refuses one that is too far (the refusal revokes
the node). **Stop enrolment** ends it: an unused code is voided; a node that
already enrolled is revoked, never just voided.

**What you choose:**

- **Role.** Server or agent; the default is the Hub's suggestion. **Joining
  as a server gives that machine full control of the cluster
  (cluster-admin):** it holds etcd's data and the cluster's keys. The Hub
  warns about an even number of servers ("an even number of servers doesn't
  add failure tolerance"). Server joins are never offered to AI tools.
- **Class.** `home` by default (the machine is unknown until it joins), or
  `cloud` or `small`.
- **Site.** `main` by default ([Sites](#sites)).
- **Ingress.** On by default for `cloud`.
- **Storage.** On by default for a non-small node at `main`; refused at
  other sites (`storage nodes must be at the primary site (main) in this
  version`).
- **Forwarded endpoint** (`--public-endpoint <ipv4>:<port>`): the node is
  behind NAT and the router forwards that UDP port to its UDP 51830. The
  first node of a site needs one reachable node ([Sites](#sites)); without
  the flag its own address is checked at its enrolment (open UDP 51830 to
  it).

A cluster node's settings in the Hub are its **name only**. A name that was
revoked can't be used again (its old kubelet certificate still names it):
pick another id. `./portcullis node list` shows the nodes as the Hub lists
them, joining ones included.

## Turning HA on

HA is turned on from the first node's command line only (there is no button
in the Hub and no API for it):

```bash
./portcullis ha status      # the checklist, quorum, nodes and guarantee
./portcullis ha enable      # asks once, then runs the ten steps
```

`ha enable` first checks the same list the Hub's page shows; nothing
changes while an item is red:

| Item | Needs |
|------|-------|
| 3 or more nodes | at least 3 nodes |
| 3 or more servers | at least 3 servers |
| Storage nodes | at least 2 storage nodes (3 recommended) |
| Ingress nodes | at least 1 ingress node (2 recommended) |
| Offsite backup destination | set an offsite backup destination first |
| N−1 check | green (shown but not gated before the switch: the single-node shape can't be green; step 10 requires it) |
| Watchdogs (fencing) | every node that will hold replicated pods has a watchdog |
| A reachable node at every site | with 2 or more sites |
| Servers within 100 ms of each other | with 2 or more sites |
| The main domain's DNS provider | automated, with its credentials in `.env` |
| No unfinished Vault HA off | — |

Then it asks you to type `enable` (`--yes` for scripts; without a terminal
`--yes` is required) and runs, each step recorded in
`secrets/kube/ha-enable.json` once it succeeded:

1. the checklist all green;
2. the confirmation;
3. Longhorn, fencing (Self Node Remediation), the snapshot controller,
   cert-manager and CloudNativePG's backup plugin installed;
4. the Hub, the domains service and the VPN service stopped while their
   volumes are copied to the replicated tier and checked (the Hub's pages and
   new VPN sign-ins are down);
5. the switch: the front door's credentials and the current certificate,
   `PORTCULLIS_HA=on`, `./portcullis up`. Traefik moves to the ingress nodes,
   and **sign-in is down for a few minutes** while it restarts there and
   Keycloak, Vault and Postgres scale out. Monitoring may raise
   `PortcullisQuorumLost` until the new voters are ready;
6. Postgres: its instances and a synchronous standby;
7. Vault: 3 raft voters;
8. the session store: its replica and 3 Sentinels;
9. the CAA account switch to the front door's ACME account. It relaxes the
   CAA record to CA-only and **waits until no cache can still hold the old
   pin** (its TTL + 1 minute, at most 15 minutes per run; a longer TTL means
   running `ha enable` again later). The current certificate stays served
   meanwhile. Then the old Traefik ACME volume is deleted;
10. `ha status` all green (waits up to 15 minutes).

Stop it (Ctrl-C), or let a step fail, and the next `./portcullis ha enable`
resumes at the first step not recorded. **There is no `ha disable`:**
leaving HA is `backup` → `init` → `restore`.

`./portcullis ha status` prints whether HA is on, how far `ha enable` got,
the checklist, the guarantee, the quorums (etcd, Vault, Sentinel), the
front door's state, each node (role, class, site, ready, fencing, N−1) and
the warnings. In HA it also asks the Vault voters itself ("no active Vault"
when none leads), warns below three Ready servers, and lists core
components whose replicas all sit on one node, with the command that moves
one. The exact `--help` is in the [CLI Reference](cli.md#ha-status).

## The HA page

**Settings → Servers** in the Hub has a **High availability** section
(administrators, Kubernetes only). It shows the
experimental banner, whether HA is on, the guarantee, the checklist with the
command to run, the warnings, the quorums, every node (role, class, site,
ready, fencing, *If it fails (N−1)*), the sites, the front door and each
name's addresses with its worst case, the replicated volumes' health and
the known gaps. The same view is the AI tool `ha_status` (read-only). Its
only action is **Maintenance on / off** per node (administrators, a fresh
sign-in, audited `ha.maintenance`; [Planned reboots and
maintenance](#planned-reboots-and-maintenance)), shown with the window's
end.

- **Guarantee.** "Zero loss on one failure" while Postgres has a synchronous
  standby; "Degraded: one more failure may lose the last writes" while it
  has none ([Postgres degraded](#postgres-degraded)).
- **When nodeadm can't be read** the page still answers, with the node items
  red ("nodeadm's snapshot isn't readable: …") and the guarantee Degraded.
- **Known gap:** "Device enrolment (enroll) runs as one copy in HA: while its
  node is down, new invites and certificate enrolments wait until it is back
  on another node. Sign-in itself keeps working."
- **Credentials note** for Porkbun: "Porkbun API keys can change every domain
  in the account: Portcullis can't narrow them".

The doctor adds the HA findings ([Hub → High availability
checks](hub.md#high-availability-checks)) and Prometheus the HA alerts
([Monitoring → High availability](monitoring.md#high-availability-alerts)).

## What a failure does

Three or more nodes at one site, HA on:

| Failure | Sign-in | Core and the Hub | Apps | Data |
|---------|---------|------------------|------|------|
| **A server or agent dies** (power loss, crash) | Keeps working. Keycloak and the gates serve from their other replicas; DNS drops the dead ingress node's address ([DNS failover](#dns-failover)). A Postgres primary there: the synchronous standby is promoted, and for up to about a minute a sign-in can fail once ([Sign-in through a node loss](#sign-in-through-a-node-loss)). A Valkey master there: the Sentinels promote the replica within seconds | Vault: a new active voter within seconds. The Hub, the domains service and wg (one copy each) are fenced, then started elsewhere with their volume: **within 5 minutes** (administration waits; sign-in doesn't) | An app without volumes starts elsewhere. An app's volumes are local to their node in this version: such an app waits for its node | No committed loss |
| **A storage disk dies** with one copy per server | Unaffected | The volume stays attached and writable on its two other copies (degraded: `ha status` says so); its copy is rebuilt on that node once the disk is back | — | No loss |
| **The node comes back** | Unaffected | Its replicas return to it: the scheduler places only new pods, so after a loss the survivors hold the moved replicas (two Keycloak replicas, the session store's master and two Sentinels on one node, say), and a second loss of *that* node could take sign-in down. The **rebalancer** (below) moves them back within minutes once every node is Ready | — | — |
| **The small node** (third voter) dies | Unaffected: each quorum keeps 2 of 3 | Unaffected | Apps pinned there stop | No loss |
| **A partition** cuts one node off | The cut-off node fences itself (its watchdog resets it within `T_fence`); the rest carry on as if it died | As above | As above | No loss, no divergence |
| **A storage disk** dies or fills | Unaffected | The volume runs on its other replica (degraded); Longhorn rebuilds a replica on another node | — | No loss |
| **Two of three servers** die | **Down**: etcd has no quorum, the API stops, nothing is promoted or moved. The survivor may reset itself | Down | Down | No loss (fenced). Recovery: bring a server back, or `backup` → `init` → `restore` |

### Rebalancing after a node comes back

In HA, core runs the Kubernetes descheduler
([kubernetes-sigs/descheduler](https://github.com/kubernetes-sigs/descheduler),
pinned by digest) as a CronJob every 3 minutes, in the core namespace:

- **Only the topology-spread strategy.** It moves a core replica only when
  a workload breaks its own spread (one node holding more of its replicas
  than the spread allows), and only when another node can take the pod
  (`nodeFit`). Pods with a volume claim stay where they are (their volume
  is on that node), and a workload with one replica is never touched.
- **Never during a recovery.** Each run first checks that every node of
  the primary site is Ready; while one isn't, the run logs "skipped" and
  ends without moving anything (a successful run, not a failed one).
- **Through the disruption budgets.** Every move is an eviction, so a
  workload never drops below its minimum: one replica moves at a time and
  sign-in keeps working (a moved session-store master is a Sentinel
  failover, a second or so).
- **Only core.** It evicts in the core namespace only; apps are never
  moved. Its rights: read nodes, pods, namespaces, priority classes,
  disruption budgets and volume claims; create evictions in the core
  namespace. See [Security & Hardening](hardening.md#the-rebalancer-high-availability).

Without HA nothing of it is installed.

### Power-off failover timing

A node that loses power is noticed and fenced in phases, bounded at
**5 minutes** from the crash to its stateful pods running elsewhere (the
drills measured 3 to 4.5 minutes):

1. k3s marks the node NotReady (about 40 s after its last lease renewal;
   each node renews every 5 s);
2. `nodeadm` opens a remediation once it has been NotReady for 30 s;
3. Self Node Remediation's safe time, `T_fence` (150 s), passes: by then a
   node that is still running has reset itself through its watchdog;
4. the out-of-service taint goes on, its volumes detach and reattach on a
   surviving replica, and the pods start there.

Replicated services don't wait for this: their other replicas already
serve, and their pods on the dead node are replaced after 30 s. Keycloak's
replicas share their caches (Infinispan over JGroups, at `main` only,
finding each other through the headless Service `keycloak-discovery`): a
lost replica is dropped from that cluster in about 10 s (heartbeats every
2 s, suspected after 8 s, verified for 2 s; ruling R36-22b), so for those
seconds a sign-in that writes to a cache shared with it can wait or fail
once.

**The remediation back-off.** A node is not remediated again within
20 minutes of its last remediation's start, so a node that keeps failing
and recovering is not reset over and over. The cost: a node that fails a
second time inside the window isn't fenced, and its replicated pods (the
Hub, domains, wg) wait for it to come back or for the back-off to end, up
to 20 minutes. A node that simply stays down needs no second remediation:
it stays fenced.

### Sign-in through a node loss

A lost node can take an LLDAP pod or the Postgres primary under LLDAP with
it, and the user directory is then unavailable for seconds to about a
minute. Nobody is signed out:

- a sign-in during the outage gets a **503 page**: "Sign-in is temporarily
  unavailable: the user directory can't be reached. You are still signed in:
  try again in a minute." The SSO cookie and the session are kept;
- a token refresh gets a retryable 503 ("The user directory is unavailable:
  try again"), so a browser keeps working on its current tokens (up to 5
  minutes after its last refresh) and refreshes normally afterwards;
- a person **deleted in LLDAP** is still refused and signed out, exactly as
  without an outage: the outage never signs anyone in.

After the directory comes back, a sign-in can still get the same "try
again" page for up to **10 seconds** (Traefik waits that long before it
tries a Keycloak replica that answered the outage page again); nobody is
signed out meanwhile.

**A clean reboot** (`systemctl reboot`, a kernel update) first stops the
node's pods: every node's kubelet gets 90 s to shut down gracefully (60 s
for ordinary pods, then 30 s for critical ones), so the Postgres primary
hands over to a replica and the session store's master to another while
the node is still there. A clean reboot can take up to 90 s longer for it.
Core sets this up on every node (a kubelet drop-in, and systemd-logind's
delay allowed to match:
[contract §20](../guides/integration-contracts.md)).

**After the Postgres primary's node is lost without a clean shutdown**
(a power cut, a crash), **for up to about a minute, a
sign-in can fail** with that page or one error (a sign-in callback error);
**trying again works.** A Keycloak connection to the LLDAP pod on a node
that went away is closed 6 s after it last got no answer, so only the
sign-in that hit it can fail; the next one reaches the other LLDAP. The details are in
[contract §8.1](../guides/integration-contracts.md#the-user-directory-unavailable-new-ha)
and [Security & Hardening](hardening.md#sessions-temporary-memberships-and-the-people-directory).

In HA Traefik also bounds its own connections to core services (1 s to
connect, 5 s idle, 15 s for response headers; none for streams), and its
sign-in checks (forwardAuth) go through entrypoints of the same Traefik on
127.0.0.1 only, so a request never hangs on a connection to a dead node.
Traefik reaches Keycloak, group-gate, forward-auth and forward-auth-ext by
replica: a replica on a lost node fails to connect within 1 s, the request
is retried on another one, and the replica that failed is left out for 10 s
and then tried again (a replica whose name no longer resolves counts the same). So a lost node doesn't fail sign-ins for
the ~40 s Kubernetes takes to notice it. With every replica of a sign-in
check unreachable the request is refused (503), never let through.
Core clients reach their own node's Traefik first. This is HA only.

### Upgrade notes

- **The sign-in gates' replica names (Task 36).** group-gate's StatefulSet
  now names its headless Service `group-gate-pods`, and forward-auth /
  forward-auth-ext become StatefulSets. Kubernetes can't change a
  StatefulSet's `serviceName` in place, so before the first
  `./portcullis up` (or `upgrade`) of an HA install made before this
  change, delete group-gate's StatefulSet and keep its pods and volumes:

  ```
  kubectl -n portcullis delete statefulset group-gate --cascade=orphan
  ```

  `up` then makes it again and takes the running pods over. Fresh installs
  and `ha enable` need nothing.

- **A new PostgreSQL major (core's CloudNativePG).** A core update
  whose `kube-images.json` names a newer PostgreSQL major never upgrades the
  Cluster by itself: the release keeps the running image (the chart
  refuses any other major), and `./portcullis upgrade` asks to run
  [`./portcullis db upgrade`](cli.md#db-upgrade) at its end. On an HA
  cluster it takes nodeadm's **database-upgrade hold** first (no drain,
  maintenance window, cordon, label change or node removal meanwhile; a
  revocation is never held up, and none may be under way when it
  starts), checks that every main server is Ready and the instances
  stand where the chart places them with a server free for each
  re-clone, and refuses with nothing changed otherwise. Sign-in and
  directory changes are down while it runs (signing people out still
  works); the archive moves to `portcullis-pg-<id>-pg<new>`. A failure
  before CloudNativePG's Job completed is rolled back by setting the old
  image back. The hold ends at the end, or on its own after 2 hours.

### Postgres durability: the trade-off

Postgres runs with one synchronous standby, `dataDurability: preferred`:

- while a standby streams, **every commit waits for it**: losing one node
  loses nothing;
- with no standby left (one server lost and another rebooting, say), the
  primary **goes on alone**: writes never stop for want of a standby. A
  commit made then can be lost if the primary dies too before a standby
  catches up. The HA page and `ha status` say `Degraded`, the doctor raises
  `pg_not_synchronous` and Prometheus `PortcullisPostgresNotSynchronous`
  for as long as that lasts.

The alternative, `required`, stopped every write (LLDAP's, so sign-in too)
in that state; availability was chosen over the last seconds of writes in a
double failure.

## DNS failover

The front door keeps **one A (and AAAA) record per healthy ingress node**
for the main domain (`<d>` and `*.<d>`), and the domains service follows it
for every added domain. Browsers try the next address when one fails, so a
dead node usually costs a few seconds of retry; removing its address is the
second step.

- **Healthy** means: the node is Ready, its Traefik pod is Ready, and the
  HTTPS probe to its public address isn't failed by a majority of the
  probers at the other sites. A one-site cluster has no such probers: it
  judges by readiness only (doctor `frontdoor_probes_internal_only`).
- **Hysteresis.** An address goes after 3 failed rounds 10 s apart (about
  30 s), comes back after 2 minutes of passing, and each name changes at
  most once a minute.
  A round where the front door can't read nodeadm's snapshot or the DNS
  provider tells it nothing: the counts pause over it, so a slow nodeadm
  delays a change by the time it missed but never blocks it. Only a real
  observation (the node seen unhealthy while its address waits to come
  back, or seen healthy while it waits to go) starts a count again. A
  round in which every prober that judges a node sent only an old answer
  (a stalled nodeagent) tells the front door nothing about that node
  either, and pauses its counts the same way. A pause longer than 2
  minutes expires: the counts start over, so an address never goes on
  failed rounds from minutes ago, nor comes back on passing ones.
- **Fail static.** The last address of a name is never removed. If every
  node looks unhealthy, nothing changes: the probers are more likely wrong
  than every ingress node at once.
- **One writer.** Only the front door holding its Lease writes DNS, so a cut
  off minority can't flip it.

**The worst case** is for clients whose resolver cached the dead address
and that don't try another: detection plus the record's TTL. The front door
uses a 60 s TTL, or the provider's minimum where it is longer:

| Provider | TTL | Worst case |
|----------|-----|------------|
| Porkbun | 600 s (its minimum) | ~10 min |
| Cloudflare, Route 53, DigitalOcean, Hetzner, Hetzner Cloud | 60 s | ~1 min |

The HA page shows each name's worst case ("worst case ~10 min for clients
that hit the dead address first, on Porkbun"), and with several sites each
site's ("if site edge fails: worst case ~1 min on Cloudflare").

**When nodeadm's own node dies**, the front door has no node readiness to
judge until nodeadm runs again on another node, and changes nothing in the
meantime. The dead node's address then goes within 45 s of nodeadm being
Ready again, at most about 150 s after the node went NotReady, instead of
about 30 s. A second nodeadm replica is a follow-up.

## The VPN after a failover

The built-in VPN's endpoint is published on the ingress nodes, and any of
them forwards to the `wg` pod. But WireGuard clients resolve the endpoint
name once, when the tunnel comes up, and most never try another address:
**after an ingress node fails, devices that were using its address must
reconnect** (turn the tunnel off and on) to pick up a healthy one. A `wg`
pod that moves because its node died is the same disruption. With
[VPN-only access](vpn.md) for everything, this is the main failover cost
people notice.

## Operations

### Keep three servers

**Get back to three servers before any maintenance.** With two servers,
etcd has no fault tolerance: while either is down, a planned restart or
reboot included, the API has no quorum, and the other server, which then
reaches neither the API nor a peer, resets itself. With two servers
everything keeps working as long as both stay up: sign-in, the apps, the
Hub. But nothing may restart, and a lost server's replicas can't be
re-made (no free server, [below](#a-lost-server)). `./portcullis status`
(with HA on) and `ha status` warn: "below 3 servers there is no fault
tolerance: a restart or reboot of one server makes the other lose quorum,
and it can fence itself (reset); add servers back to 3 before any
maintenance (./portcullis node add)". Both count **Ready** servers: a dead
or NotReady one adds no tolerance.

A cooperative **removal of a server is refused while 3 or fewer servers are
healthy** ("removing <id> would leave fewer than 3 servers"): add the new
server first, then remove the old one. Agents can be removed at any time,
within the pods' disruption budgets.

### Planned reboots and maintenance

A clean reboot stops the node's pods first (up to 90 s,
[above](#sign-in-through-a-node-loss)), but `nodeadm` still can't tell a
planned reboot from a lost node. A node that stays
NotReady for more than 30 s (k3s itself takes about 40 s to mark it, and a
server's shutdown alone can take over a minute) gets a remediation, and Self
Node Remediation **fences it once more as it boots**: one extra reset, so
the reboot may take a second boot. Nothing is lost.

Only a node in **maintenance** is excluded (`kubectl cordon` doesn't
count). For a planned reboot:

1. `./portcullis ha maintenance <node> on` (or **Maintenance on** on the HA
   page, with a fresh sign-in). The node is cordoned, the Postgres primary
   moved off it, its pods drained under their disruption budgets, and its
   Longhorn copies moved when every one of them has another storage node
   to go to; with three replicas on three servers they can't, and the
   volumes run on their other two copies while it is away.
2. Reboot it. It isn't fenced while the window holds.
3. Once `./portcullis ha status` shows it Ready again,
   `./portcullis ha maintenance <node> off`.

The window **ends on its own 2 hours** after it started (audited
`ha.maintenance.expired`, and the node is uncordoned): a forgotten one
can't keep fencing off. It is refused for a server when the servers left
working would lose etcd's majority (the last server included), and with
fewer than 3 left only with `--confirm` (one more failure meanwhile stops
the cluster). `ha status` shows each node's window (`MAINTENANCE until …`).
Reboot one node at a time.

The node `nodeadm` runs on can be put in maintenance like any other:
`nodeadm` finishes the window, the cordon, the switchover, the drain and the
storage first, answers, and only then moves itself to another server; the
command waits until the new `nodeadm` shows the window ("nodeadm ran on
<node>: it moved to another server, which shows the window"). If the
command loses its answer (the Hub's own pod was on that node, or `nodeadm`
moved), it asks again: running `on` or `off` twice is safe, and never
leaves a node half in maintenance.

**Host care.** A reboot by [host care](host-care.md#host-care-on-kubernetes),
which is optional, uses this same maintenance route with more limits.
Portcullis runs the same with host care off. nodeadm grants a node a window
for host care only inside its host-care window or for a pending reboot
request from the Hub, at most once per node in 24 hours, and only while no
operation runs and no other node is in maintenance or cordoned. It refuses
while a database upgrade runs or the node is being removed. On a server node
it also needs every other server Ready and an etcd member (otherwise
`quorum_lost`); when that holds, host care's window confirms the quorum
warning itself, and the audit names it as host care's. An admin's
`./portcullis ha maintenance` works as before, and its `on` takes over a
window host care opened. The windows host care opened
are listed on the node's card in the Hub.

### Removing a node

**Settings → Servers → Remove…** (typed id, fresh sign-in) or
`./portcullis node remove <id>`: cordon, drain (disruption budgets
respected; refused when a quorum or a replica count would drop below its
minimum), Longhorn's replicas moved off, the etcd member removed (a
server), the node object deleted, its certificate revoked, then k3s
uninstalled on it. A refusal uncordons the node. A removal interrupted by a
Hub restart counts as a Stop: before the delete the node is uncordoned
again; after it the uninstall finishes.

### Revoking a node

**Revoke…** in the Hub or `./portcullis node revoke <id>` (typed id) is for
a lost, stolen or compromised machine. It never drains. In order:

1. the security steps, at once: its certificate revoked, its bootstrap
   tokens deleted, the cluster's server token rotated;
2. if the node holds the Postgres primary, a switchover to another instance
   is asked for, bounded to **60 s** (after the credential revocation, so
   revocation never waits on Postgres);
3. if the node is live (Ready), Longhorn is asked to evict it — its
   replicas moved elsewhere — and the revoke waits for its replicas and the
   volumes attached there to leave, at most **3 min**, then goes on
   whatever happened (recorded as "evict timed out"); the wait never goes
   past the 10-minute mesh-cut deadline, which storage work never extends.
   With three servers there's nowhere
   to move a third copy, so this usually times out: the other two copies
   are elsewhere already;
4. the surviving servers restart one at a time on the new token, each only
   while etcd has quorum;
5. `nodeadm` cuts the node off the mesh on every other node (no Hub needed:
   the Hub may have run on that node), at the latest 10 minutes after the
   revoke started;
6. once it has seen the node cut off for 150 s in a row (NotReady, its
   lease stale, no WireGuard peer or handshake for it anywhere), it puts the
   node out of service, so its volumes detach and its pods start elsewhere;
7. the node object and its etcd member removed, and, for a server, the
   token rotated a second time.

So **a revoke takes about 2.5 minutes longer** than its security steps.
`node revoke` waits for the Hub at most 10 minutes (`NODE_REVOKE_WAIT`), then
says what is pending and exits 1; `nodeadm` finishes on its own.

- **"waiting for <id> to be cut off"**: the machine still answers. **Power
  it off (or cut its network)**; `nodeadm` then sees the evidence and
  finishes. There is deliberately no flag that skips this wait.
- **Parked** ("revoked; waiting for quorum to remove its etcd member"):
  etcd has no quorum. The security steps are done; the node object and the
  etcd member go once quorum returns. A parked server can still read the
  cluster's data through etcd until then.
- **A revoked node resets itself** about a minute after its revoke: its k3s
  credentials are refused, and its fencing agent, cut off from the API,
  resets the machine. Nothing of the cluster runs there afterwards, and
  nothing is uninstalled (the machine may be lost or hostile). **Wipe it
  (reinstall its OS) before it joins again**, under a new id.
- **A node that was off during a revoke** still has the revoked node as a
  mesh peer when it comes back. At every start its nodeagent fetches
  nodeadm's **signed cut list** (the nodes nodeadm cut off the mesh) and
  drops those peers at once, before the Hub sends it a new plan. It trusts
  the list only when nodeadm's own certificate signed it, under the CA the
  node pinned when it joined, and only a fresh one; it only ever removes
  peers from it. Until a list it can check arrives (nodeadm unreachable),
  it changes nothing and asks again every minute.
- **In a 3-server cluster** a dead server's revoke runs the survivors'
  restarts with no quorum margin: it may fence one survivor once, and
  recovers.
- **A compromised server** also held etcd's peer certificates and the
  cluster's CA keys on its disk. A revoke doesn't rotate those: run
  `k3s certificate rotate-ca` by hand
  ([Security & Hardening](hardening.md#nodeadm-high-availability)).

### Runbooks

#### A lost server

A server is gone for good (dead hardware, a lost VM):

1. **Revoke it:** `./portcullis node revoke <id>`. If it says "waiting for
   <id> to be cut off", make sure the machine is off.
2. **See what's stuck.** `./portcullis status` warns for each replica whose
   local volume was on that server: "<set>'s <pod> is stuck: its volume
   <claim> is on <node>, a server that's gone (./portcullis ha
   repair-replicas)". Vault's voters, the gates and Postgres instances keep
   their data on local volumes, so they can't follow the server.
3. **Run `./portcullis ha repair-replicas`.** With only two servers left it
   **refuses** the members that need a server of their own:
   "vault/vault-1: no free server for it (every live, schedulable server
   holds a member of vault): add a server first, then repair". It repairs
   what it can, then ends with "refused: add a server first, then repair:
   vault/vault-1 …" and **exit status 3**. That isn't an error (no
   `ERROR:` line): nothing failed, a server is missing. Exit 1 is a real
   failure ("a repair failed") or nothing allowed to repair, 2 a usage
   error, 0 everything repaired.
4. **Add a server** (`./portcullis node add <new-id>`, a new id), or join the
   wiped machine again under a new id. etcd is back to three members.
5. **Run `./portcullis ha repair-replicas` again.** It first lets the new
   server's API server through the storage and database webhooks' network
   policies (they name the servers' addresses; `./portcullis up` does the
   same), so Longhorn can rebuild the third copy of each volume there.
   Then each stuck member is re-made on the new server and re-syncs from
   the others; a Postgres instance is replaced by CloudNativePG, one at a
   time. With two servers (step 3) the Postgres instance on the gone
   server is refused like Vault's member: CloudNativePG keeps one instance
   per server.
6. `./portcullis ha status` all green; `status` no longer lists stuck
   replicas.

#### Two members on one server

`./portcullis status` and `./portcullis ha status` (under "Sharing a
server:") warn when two members of one StatefulSet keep their local
volumes on the same server: "vault's vault-0 and vault-1 keep their local
volumes on one server, <node> (made before the free-server rule): losing
<node> loses both copies, and its next reboot can leave one
unschedulable". Today's `repair-replicas` never does this (it waits for a
free server); a repair run by an older version, while fewer servers lived
than members, could. This is **detection only**: nothing is moved or
deleted for you, and a set that can't be read is said as such ("couldn't
check whether two members of a StatefulSet share a server"), never as
"none".

To spread them again, once a server holds no member of that set, move one
of the two members by hand the way `repair-replicas` would: for Vault,
remove its raft peer first (`vault operator raft remove-peer <pod>`), then
delete that member's claim and pod (`kubectl -n portcullis delete pvc
<claim> --wait=false && kubectl -n portcullis delete pod <pod>`); the
StatefulSet makes it again on the free server and it re-syncs from the
others. Do one member at a time, and only while the rest of the set is
Ready.

Vault's raft autopilot also drops a dead voter after 10 minutes, but never
below three voters, so with three it acts only once a fourth exists;
`repair-replicas` removes the gone member's peer itself.

#### Postgres degraded

The guarantee says "Degraded: one more failure may lose the last writes"
(`pg_not_synchronous`): Postgres has no synchronous standby, and writes
continue on the primary alone.

1. `./portcullis ha status`: are all servers Ready? A standby on a rebooting
   node comes back by itself within minutes.
2. `./portcullis status`: an instance stuck on a gone server
   (`postgres/portcullis-pg-<n>`) needs `./portcullis ha repair-replicas`,
   which never touches the primary and needs the primary and one more
   instance ready. With no free server, add one first.
   So does a replica **crash-looping on a live server** ("postgres's
   portcullis-pg-<n> is crash-looping on <node>"; seen after two failovers
   minutes apart, when the cut-off former primary kept writing to the WAL
   archive and the replica's history no longer matches it): the repair
   re-clones it from the primary through CNPG, under the same rules.
   It does so **even with only the primary ready** when the replica's own
   last log shows a failed recovery as a standby: its `pg_controldata`
   says "shut down in recovery" (or "in archive recovery"), so it holds no
   writes of its own, and its startup process stopped with a PANIC or
   FATAL such as "could not locate a valid checkpoint record". Its server
   must be Ready. Seen after a switchover onto a server that was cut off a
   minute later: the new primary's timeline history never reached the WAL
   archive, the next failover reused the same timeline number, and the
   cut-off instance, a standby again, couldn't start on the archive's
   copy. If another instance is also stuck on a gone server, both are
   repaired in that one run (CNPG adds an instance only while every
   instance answers, so neither comes back alone). If that other instance
   can't be repaired yet (no free server), the re-clone waits too: it is
   refused and named ("re-cloned once … can be repaired too"), nothing of
   it deleted. Add a server, then run the repair again.
   A former primary that crash-loops (its log says "in production" or
   "shut down") may hold the last writes: it is still repaired only with
   the primary and one more instance ready.
   An instance that **runs but never becomes Ready because its pg_rewind
   keeps failing** ("postgres's portcullis-pg-<n> on <node> can't rejoin:
   its pg_rewind keeps failing") is repaired the same way, with the
   primary and one more instance ready. Seen when a former primary's
   server restarted in the middle of its pg_rewind: an interrupted
   pg_rewind leaves the data unusable for another one ("could not find
   common ancestor of the source and target cluster's timelines"), and
   CloudNativePG retries it forever.
3. If an instance runs but doesn't stream, look at the Cluster:
   `kubectl -n cnpg-system get cluster portcullis-pg` (with the CLI's
   context, `secrets/kube/kubeconfig`).

#### A Vault member Pending

`vault-<n>` stays Pending after a server was lost: its raft data is on that
server's local volume. That's the lost-server case: revoke the server, add
one, `./portcullis ha repair-replicas` (it removes the old raft peer first).
Vault keeps working on its two other voters meanwhile.

If instead **no Vault voter is active** (`ha status`: "no active Vault";
alert `PortcullisVaultNoActive`): certificates can't be issued and new
sign-in setups fail, while passkey, password and code sign-in go on. Wait
3 minutes: each voter restarts itself when it can't reach an active node
for 60 s, and one becomes active again. If none does, check the voters' logs
(`kubectl -n portcullis logs vault-0`).

#### A directory outage

People see "Sign-in is temporarily unavailable: the user directory can't be
reached" (503): LLDAP or its Postgres is restarting or failing over. They
stay signed in; trying again in a minute works. If it lasts:

1. `kubectl -n portcullis get pods -l portcullis.io/component=lldap` (or
   `./portcullis status`): an LLDAP pod is Ready only while its database
   answers.
2. `./portcullis ha status`: the Postgres primary and the guarantee.
3. LLDAP's log shows `ERROR … Authentication error for user
   "portcullis-readiness-none"` every 5 s per pod. **That is its readiness
   probe, not an attack:** the probe logs in as a user that never exists.
   The name is reserved: an LLDAP administrator who creates a user called
   `portcullis-readiness-none` with the probe's password would turn every
   LLDAP pod unready, and anyone could sign in to LLDAP with it. Don't
   create it: the Hub and enroll refuse the name, but LLDAP's own UI
   doesn't. If it exists, `./portcullis status` warns ("LLDAP has a user
   named portcullis-readiness-none …") and the Hub's doctor raises
   `lldap_readiness_user` (Problem, any Kubernetes install); delete the user
   in LLDAP's admin UI.

## Sites

Nodes may sit at several **sites** (a home and a cloud region, say), joined
by the one mesh across NAT. This is the cross-site slice, and its scope is
narrow:

- **What it does:** the **front door survives the loss of one site's
  ingress.** Each site's ingress nodes publish their own addresses, and when
  a site goes dark its addresses leave DNS, so the public entry keeps
  working from the other sites.
- **What it doesn't:** sign-in and the data **stay at `main`**. Postgres,
  Vault, the Sentinels and the session store, the Hub, LLDAP, Keycloak, the
  gates, enroll, mcp-gate, wg, domains and Longhorn's disks are pinned to
  `main`. If `main` is lost, sign-in is down; another site doesn't take
  over. The primary site is always `main`.
- **Storage only at `main`.** Storage can't be turned on for a node at
  another site.
- **A reachable node per site.** With two or more sites, every site needs
  one node reachable on UDP 51830: a cloud node, or one forwarded UDP port
  (`--public-endpoint`). Otherwise: "site <s> needs one node reachable on UDP
  51830 first (a cloud node, or one forwarded port)". Its lowest-id
  reachable node is the site's **gateway**: NATed nodes of two sites reach
  each other through it. A new endpoint counts as reachable only once a node
  at another site proves it with a handshake (within 2 minutes; the page
  says "its endpoint isn't confirmed yet" until then). While a node joins,
  only the endpoint given with `--public-endpoint`, or the one its enrolment
  verified, counts (a public address it finds on its own counts once it has
  joined). The **first node of a new site without `--public-endpoint`**
  (a cloud server behind 1:1 NAT, say: AWS, Lightsail) gets its address
  **checked at its enrolment**: the address it connects from, on UDP 51830,
  is sent a one-time challenge by a node at another site, which only the
  joining machine can answer (with a key it sent inside the enrolment).
  Answered, that address is its endpoint, as `--public-endpoint` would have
  been. Not answered (the port isn't open to it, a NAT that maps ports, no
  node at another site to check from), the join stops with: "site <s> has
  no node reachable on UDP 51830: add its first node with --public-endpoint
  <public ipv4>:<port> (a UDP port forwarded to it): <why>" — nothing is
  released, and the code can be used again for 15 minutes once the port is
  open. An endpoint is never trusted without the check. Endpoints are judged only while a node at
  another site can judge them; with none, each keeps its last verdict.
- **A blocked direct path goes through a relay.** When two nodes at
  different sites that should talk directly see no handshake from each
  other for over 3 minutes (a firewall or a NAT drops their path), while
  both still reach a third, reachable node, the Hub plans that pair through
  that node, in both directions. It tries the direct path again after 30
  minutes; still blocked, it relays again for 60, 120, then up to 240
  minutes at a time. The relay forwards only mesh traffic between enrolled
  nodes, as a site's gateway does. The Hub's log says when a pair is
  relayed and when it goes direct again.
- **Round trips.** Measured over the mesh (the 95th percentile of 20
  rounds): a server needs 100 ms or less to every server, an agent 250 ms or
  less; 80 % of the limit warns (`mesh_rtt_high`). Too far, the node can't
  join: "too far for one cluster: <n> ms (servers need 100 ms or less)".
- **The 2-site rule.** With exactly two sites the servers stay at `main`:
  the site holding 2 of the 3 voters is the only one that can survive on its
  own. The HA page and the doctor say: "Only main can survive on its own:
  add a tie-breaker at a third location (a small cloud VM or a Pi
  elsewhere)." With three or more sites the Hub spreads the servers so that
  no site holds a majority of them.
- **The worst case per site.** The HA page shows "if site <s> fails: worst
  case ~<m> min on <provider>" ([DNS failover](#dns-failover) has the
  per-provider figures).
- **Blind probers.** A node probes the other sites' ingress nodes from the
  outside. A prober whose own uplink is down fails every target, and its
  own reference too: such a **blind** prober's round is thrown away, so a
  site that lost its internet can't vote the other sites' nodes out of DNS.
  An address is removed only when a majority of the probers at other sites
  that can still see the internet fail it, and with two or more sites when
  the failing probers span at least two sites; a tie keeps it.

## Limits

- **One site for sign-in and data** (`main`); other sites add front-door
  failover only. No promotion at another site, no asynchronous replicas.
- **No 2-node HA**, and two servers have no fault tolerance.
- **No `ha disable`:** leaving HA is `backup` → `init` → `restore`.
- **No maintenance command** yet: planned reboots get fenced once.
- **Apps' volumes are local** to their node in this version: an app with
  volumes waits for its node. Per-volume storage tiers for apps (replicated,
  shared NFS), snapshots, the Docker migration paths, assisted recovery and
  disaster-recovery sites are later phases.
- **Device enrolment** runs as one copy (the HA page's known gap).
- **One nodeadm replica:** DNS failover for the node nodeadm ran on is
  slower (about 150 s).
- **A compromised server** needs a manual `k3s certificate rotate-ca`.
- **Point-in-time recovery** from the Postgres archive isn't built: restores
  use the core backup.
