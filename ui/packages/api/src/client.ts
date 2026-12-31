import createClient from 'openapi-fetch';
import type { components, paths } from './schema';

export type { components, paths };

/** GET /api/session: the signed-in caller's runtime page values (ruling R7). */
export type Session = components['schemas']['Session'];
export type SessionImpersonation = components['schemas']['SessionImpersonation'];
export type SessionRoles = components['schemas']['SessionRoles'];

/** GET /vpn/api/session: the VPN page's reduced session, off the VPN (Plan 9g; contract §5.1). */
export type VPNSession = components['schemas']['VPNSession'];
/** The VPN page's own devices (GET/POST /vpn/api/devices…; Plan 9g). */
export type VPNDevicesPage = components['schemas']['VPNDevicesPage'];
export type VPNDeviceView = components['schemas']['VPNDeviceView'];
export type VPNDeviceConfig = components['schemas']['VPNDeviceConfig'];
export type VPNAddBody = components['schemas']['VPNAddBody'];
export type VPNRenewBody = components['schemas']['VPNRenewBody'];

/** Settings → Sign-in types (Plan 7a Task 1; contract §8.1). */
export type SignInView = components['schemas']['SignInView'];
export type SignInMethodView = components['schemas']['SignInMethodView'];
export type SignInTemplateView = components['schemas']['SignInTemplateView'];
export type UseRef = components['schemas']['UseRef'];
export type SignInChange = components['schemas']['SignInChange'];
export type RuleNode = components['schemas']['RuleNode'];
export type TemplatePreview = components['schemas']['TemplatePreview'];
export type GroupScore = components['schemas']['GroupScore'];
export type SignInDraft = components['schemas']['SignInDraft'];
export type SignInImpact = components['schemas']['SignInImpact'];
export type AffectedApp = components['schemas']['AffectedApp'];
export type Blocked = components['schemas']['Blocked'];
export type LimitsView = components['schemas']['LimitsView'];
export type ImpersonationsView = components['schemas']['ImpersonationsView'];
export type ImpersonationView = components['schemas']['ImpersonationView'];

/** The Updates operations (Plan 2; contract §11.7, §11.12, §13.19). */
export type UpdatesList = components['schemas']['UpdatesList'];
export type UpdateWindow = components['schemas']['UpdateWindow'];
export type UpdateView = components['schemas']['UpdateView'];
export type UpdateChange = components['schemas']['UpdateChange'];
export type RevisionView = components['schemas']['RevisionView'];
export type UpdateSecurity = components['schemas']['UpdateSecurity'];
export type UpdateFailure = components['schemas']['UpdateFailure'];
export type TemplateMajorChange = components['schemas']['TemplateMajorChange'];
export type UpdateDatabaseChange = components['schemas']['UpdateDatabaseChange'];
export type UpdateNow = components['schemas']['UpdateNow'];
export type UpdatePreview = components['schemas']['UpdatePreview'];
export type OpStep = components['schemas']['OpStep'];
export type ImagePull = components['schemas']['ImagePull'];
export type OpRecord = components['schemas']['OpRecord'];
export type Created = components['schemas']['Created'];
export type DatabaseUpgradeView = components['schemas']['DatabaseUpgradeView'];
export type DBBatchPreview = components['schemas']['DBBatchPreview'];
export type DBBatchItem = components['schemas']['DBBatchItem'];
export type ServicePlan = components['schemas']['ServicePlan'];
export type DBUpgradeHop = components['schemas']['DBUpgradeHop'];
export type DBMajor = components['schemas']['DBMajor'];
export type FreshAuthInfo = components['schemas']['FreshAuthInfo'];
export type UpdateSettings = components['schemas']['UpdateSettings'];
export type AsyncOp = components['schemas']['AsyncOp'];
export type SourceSyncStatus = components['schemas']['SourceSyncStatus'];
export type SourceSyncResult = components['schemas']['SourceSyncResult'];

/** The Apps list and Marketplace operations (Plan 3a; contract §3, §11, §13). */
export type InstanceView = components['schemas']['InstanceView'];
export type InstanceStatus = components['schemas']['InstanceStatus'];
export type Bypass = components['schemas']['Bypass'];
export type BypassPath = components['schemas']['BypassPath'];
export type Compat = components['schemas']['Compat'];
export type CatalogEntry = components['schemas']['CatalogEntry'];
export type Manifest = components['schemas']['Manifest'];
export type HubStatus = components['schemas']['HubStatus'];
export type SourceView = components['schemas']['SourceView'];
export type RuntimeInfo = components['schemas']['RuntimeInfo'];
export type DriftReport = components['schemas']['DriftReport'];
export type DriftItem = components['schemas']['DriftItem'];
export type DriftResolved = components['schemas']['DriftResolved'];
export type MissingGroups = components['schemas']['MissingGroups'];
export type MissingGroupsItem = components['schemas']['MissingGroupsItem'];
export type MissingGroupsCreated = components['schemas']['MissingGroupsCreated'];
export type UserSweepStatus = components['schemas']['UserSweepStatus'];
export type OpSummary = components['schemas']['OpSummary'];
export type ContainerStatus = components['schemas']['ContainerStatus'];
export type SettingsPanel = components['schemas']['SettingsPanel'];
export type PortDefinition = components['schemas']['PortDefinition'];
export type UsageView = components['schemas']['UsageView'];
/** GET /api/directory as an administrator (every Hub listener caller). */
export type DirectoryView = components['schemas']['DirectoryView'];
export type DirectoryGroup = components['schemas']['DirectoryGroup'];
export type DirectoryUser = components['schemas']['DirectoryUser'];

// The person page (Plan 9b; contract §9.5–§9.8, §19.9).
/** A user in GET /api/directory's non-admin view (DirectoryPeopleView). */
export type DirectoryPeopleUser = components['schemas']['DirectoryPeopleUser'];
/** A directory user's can: what the caller may do to them (a hint; the Hub still refuses). */
export type PersonCan = components['schemas']['PersonCan'];
/** GET /api/directory/users/{u}/signin and what the caller may do there. */
export type PersonSignIn = components['schemas']['PersonSignIn'];
export type HelpCan = components['schemas']['HelpCan'];
export type SignInMethodRow = components['schemas']['SignInMethodRow'];
export type SignInPasskeyRow = components['schemas']['SignInPasskeyRow'];
export type SignInAuthenticatorRow = components['schemas']['SignInAuthenticatorRow'];
export type SignInCertRow = components['schemas']['SignInCertRow'];
export type SignInAppNeed = components['schemas']['SignInAppNeed'];
/** POST /api/directory/users/{u}/impersonation: body and answer. */
export type ImpersonationStartBody = components['schemas']['ImpersonationStartBody'];
export type StartedImpersonation = components['schemas']['StartedImpersonation'];
/** GET /api/directory/users/{u}/apps. */
export type PersonAppsView = components['schemas']['PersonAppsView'];
export type PersonApp = components['schemas']['PersonApp'];
export type PersonValue = components['schemas']['PersonValue'];
/** GET /api/directory/users/{u}/mail. */
export type PersonMailView = components['schemas']['PersonMailView'];
export type MailPasswordView = components['schemas']['MailPasswordView'];
/** GET /api/directory/audit: an entry with the fields the Hub reads from it (§9.5; HistoryEntry is the sign-in history's). */
export type DirHistoryEntry = components['schemas']['DirHistoryEntry'];

// The instance page (Plan 3b).
/** GET /api/templates/logs/{id}: structured lines, text only. */
export type LogsView = components['schemas']['LogsView'];
export type LogLine = components['schemas']['LogLine'];
/** PUT /api/instances/{id}/reach's body; GET /api/vpn's reach values. */
export type ReachView = components['schemas']['ReachView'];
export type VPNView = components['schemas']['VPNView'];
export type VPNProviderView = components['schemas']['VPNProviderView'];
/** GET /api/servers. */
export type ServersPage = components['schemas']['ServersPage'];
export type ServerView = components['schemas']['ServerView'];
export type ServerProblem = components['schemas']['ServerProblem'];
export type ServerDetail = components['schemas']['ServerDetail'];
export type BackupSchedule = components['schemas']['BackupSchedule'];
export type AddServerBody = components['schemas']['AddServerBody'];
export type AddServerAnswer = components['schemas']['AddServerAnswer'];
export type ServerSettingsBody = components['schemas']['ServerSettingsBody'];
/** GET /api/ha (Plan 7f Task 2; contract §20.1). */
export type HAView = components['schemas']['HAView'];
export type HANode = components['schemas']['HANode'];
export type HAItem = components['schemas']['HAItem'];
export type HASite = components['schemas']['HASite'];
export type HADNS = components['schemas']['HADNS'];
export type HAMaintenanceAnswer = components['schemas']['HAMaintenanceAnswer'];
export type DomainView = components['schemas']['DomainView'];
export type DomainsUnavailable = components['schemas']['DomainsUnavailable'];
export type DoctorReport = components['schemas']['DoctorReport'];
export type DoctorFinding = components['schemas']['DoctorFinding'];
export type DoctorOpInProgress = components['schemas']['DoctorOpInProgress'];
export type FreshProof = components['schemas']['FreshProof'];
export type ConfirmFreshBody = components['schemas']['ConfirmFreshBody'];

// The instance page's Settings and Expert tabs (Plan 3c).
/** PUT /api/instances/{id}/settings and its preview's body: only what changed. */
export type SettingsBody = components['schemas']['SettingsBody'];
export type PersonChange = components['schemas']['PersonChange'];
export type GroupValueInput = components['schemas']['GroupValueInput'];
/** A secret change: write-only (never answered). */
export type SecretChange = components['schemas']['SecretChange'];
export type RecordsChange = components['schemas']['RecordsChange'];
export type RecordItemInput = components['schemas']['RecordItemInput'];
export type SaveResult = components['schemas']['SaveResult'];
export type RecordsSaved = components['schemas']['RecordsSaved'];
/** POST /api/instances/{id}/settings/retry; SaveResult.deliveries. */
export type DeliveryReport = components['schemas']['DeliveryReport'];
export type UnitResult = components['schemas']['UnitResult'];
export type Preview = components['schemas']['Preview'];
export type OptionPreview = components['schemas']['OptionPreview'];
export type PersonPreview = components['schemas']['PersonPreview'];
/** SettingsPanel.options[]: one option as the panel shows it. */
export type OptionView = components['schemas']['OptionView'];
/** A records option's field (OptionView.record.fields[]). */
export type ManifestOption = components['schemas']['ManifestOption'];
export type PersonSetting = components['schemas']['PersonSetting'];
export type GroupValue = components['schemas']['GroupValue'];
export type SecretView = components['schemas']['SecretView'];
export type PopulationView = components['schemas']['PopulationView'];
export type RecordsView = components['schemas']['RecordsView'];
export type RecordView = components['schemas']['RecordView'];
export type ResolveReason = components['schemas']['ResolveReason'];
/** POST /api/instances/{id}/settings/records/{key}: {id, rev}. */
export type RecordAdded = components['schemas']['RecordAdded'];
/** PUT /api/instances/{id}/settings/entries/{key}/{user}. */
export type EntryRow = components['schemas']['EntryRow'];
/** GET /api/instances/{id}/signin. */
export type InstanceSignIn = components['schemas']['InstanceSignIn'];
export type TemplateChoice = components['schemas']['TemplateChoice'];
export type BlockedPerson = components['schemas']['BlockedPerson'];
/** GET /api/instances/{id}/env: {rows}. */
export type EnvView = components['schemas']['EnvView'];
/** One env row as the server sends it (secret rows carry no value). */
export type EnvRowView = components['schemas']['EnvRow'];
/** PUT / DELETE /api/instances/{id}/env/{name}: {row, effect}. */
export type EnvChange = components['schemas']['EnvChange'];
/** GET /api/templates/compose/{id}. */
export type ComposeView = components['schemas']['ComposeView'];
/** PUT /api/templates/compose/{id}: {restart_required, status}. */
export type OverrideSaved = components['schemas']['OverrideSaved'];
/** POST /api/templates/exec/{id}. */
export type ExecResult = components['schemas']['ExecResult'];
/** GET /api/folders: {folders}. */
export type FoldersList = components['schemas']['FoldersList'];
export type FolderView = components['schemas']['FolderView'];
/** One instance option that uses a folder (FolderView.uses). */
export type FolderUseView = components['schemas']['FolderUseView'];
/** POST /api/folders' body (201 FolderCreated: {folder, warnings}). */
export type FolderInput = components['schemas']['FolderInput'];
export type FolderCreated = components['schemas']['FolderCreated'];
/** PUT /api/folders/{id}'s body; it and recheck/apply answer {folder}. */
export type FolderUpdateBody = components['schemas']['FolderUpdateBody'];
export type FolderAnswer = components['schemas']['FolderAnswer'];
/** POST /api/folders/check's body and answer. */
export type FolderCheckBody = components['schemas']['FolderCheckBody'];
export type PathCheck = components['schemas']['PathCheck'];
export type OwnerCount = components['schemas']['OwnerCount'];
/** One use the admin wants (assign preview / apply bodies). */
export type FolderUse = components['schemas']['FolderUse'];
/** POST /api/folders/{id}/assign/preview's body (200 AssignPlan). */
export type AssignRequest = components['schemas']['AssignRequest'];
/** POST /api/folders/{id}/assign/apply's body (202 OpAccepted). */
export type AssignApplyBody = components['schemas']['AssignApplyBody'];
/** POST /api/folders/{id}/undo/apply's body (202 OpAccepted). */
export type PlanHashBody = components['schemas']['PlanHashBody'];
/** POST /api/folders/{id}/recheck/preview's answer and apply's body. */
export type IdentityCheck = components['schemas']['IdentityCheck'];
export type FolderIdentity = components['schemas']['FolderIdentity'];
export type RecheckApplyBody = components['schemas']['RecheckApplyBody'];
/** POST /api/instances: the setup form's body (202 AsyncOp). */
export type InstanceCreateBody = components['schemas']['InstanceCreateBody'];
/** GET /api/instances/defaults: host routers, domains, pre-filled hostnames. */
export type InstanceDefaults = components['schemas']['InstanceDefaults'];
export type HostRouter = components['schemas']['HostRouter'];
export type InstanceDomain = components['schemas']['InstanceDomain'];
/** GET /api/instances/{id}/db-upgrade: the plan, steps, refusals and fresh_auth. */
export type DBUpgradePreview = components['schemas']['DBUpgradePreview'];
export type DBUpgradeStep = components['schemas']['DBUpgradeStep'];
/** POST /api/instances/{id}/db-upgrade's body (202 AsyncOp). */
export type DBUpgradeBody = components['schemas']['DBUpgradeBody'];
/** POST /api/instances/{id}/db-hold/release: {databases, released}. */
export type DBHoldReleased = components['schemas']['DBHoldReleased'];
export type DatabaseView = components['schemas']['DatabaseView'];
/** GET /api/instances/{id}/backups: one archive. */
export type BackupView = components['schemas']['BackupEntry'];
/** GET /api/backups (and /api/instances/{id}/backups): one archive; the same schema as BackupView. */
export type BackupEntry = components['schemas']['BackupEntry'];
/** Whether core's backup holds an archive (`offsite` | `local` | `not_yet` | `unknown`). */
export type InCore = BackupEntry['in_core'];
/** GET /api/backups/core: core's last backups and its timer. */
export type CoreBackupStatus = components['schemas']['CoreBackupStatus'];
export type CoreBackupRun = components['schemas']['CoreBackupRun'];
/** GET /api/backups/schedules: one server's app backup schedule. */
export type BackupScheduleView = components['schemas']['BackupScheduleView'];
/** GET /api/nav-counts: the navigation bar's badge counts. */
export type NavCounts = components['schemas']['NavCounts'];
/** NavCounts.settings: every Settings tab's attention (null when unreadable). */
export type SettingsAttention = components['schemas']['SettingsAttention'];
/** One Settings tab's attention: its count, tone and reasons. */
export type SettingsTabAttention = components['schemas']['SettingsTabAttention'];
/** One thing a nav badge counts; the page it leads to lists it (count == items.length). */
export type AttentionItem = components['schemas']['AttentionItem'];
/** One volume of a backup or restore step (OpStep.volumes). */
export type VolumeProgress = components['schemas']['VolumeProgress'];
/** A coded warning (OpRecord.warning_details, beside warnings). */
export type OpWarning = components['schemas']['OpWarning'];
/** POST /api/instances/restore's body (202 AsyncOp). */
export type RestoreAsBody = components['schemas']['RestoreAsBody'];
/** GET /api/usage/instances/{id}: the instance's usage group. */
export type InstanceUsage = components['schemas']['UsageGroup'];
/** GET /api/instances/{id}/credentials: one entry per person_secret option. */
export type CredentialsView = components['schemas']['CredentialsView'];
export type CredentialRow = components['schemas']['CredentialRow'];
export type HookFolder = components['schemas']['HookFolder'];
/** GET / PUT /api/instances/{id}/availability. */
export type AvailabilityView = components['schemas']['AvailabilityView'];
export type AvailabilityNode = components['schemas']['AvailabilityNode'];
export type RunsOn = components['schemas']['RunsOn'];
export type NMinus1Result = components['schemas']['NMinus1Result'];
/** PUT /api/instances/{id}/availability's body. */
export type AvailabilityBody = components['schemas']['AvailabilityBody'];
/** PUT /api/instances/{id}/availability's 409 when the N−1 check refuses. */
export type AvailabilityRefusal = components['schemas']['AvailabilityRefusal'];
/** What an op record's hint points at (`ports` | `settings`). */
export type HintAction = NonNullable<OpRecord['hint_action']>;

// Mail, AI and VPN instance tabs (Plan 3f).
/** GET /api/instances/{id}/mail-provider. */
export type MailProviderGetView = components['schemas']['MailProviderGetView'];
/** PUT /api/instances/{id}/mail-provider's body. */
export type MailProviderBody = components['schemas']['MailProviderBody'];
/** POST /api/mail/provider/switch's body. */
export type MailSwitchBody = components['schemas']['MailSwitchBody'];
/** POST /api/mail/admin-view's answer. */
export type MailAdminViewResponse = components['schemas']['MailAdminViewResponse'];
/** Wire/unwire/switch 202 answer. */
export type MailWireAccepted = components['schemas']['MailWireAccepted'];
/** GET /api/mail/status. */
export type MailStatusView = components['schemas']['MailStatusView'];
export type MailVoidView = components['schemas']['MailVoidView'];
export type MailHold = components['schemas']['MailHold'];
export type MailProviderSummary = components['schemas']['MailProviderSummary'];

// Settings → Mail (Plan 7d; contract §19.9).
/** Settings → Mail: the PUTs' 200 answer. */
export type MailSettingsView = components['schemas']['MailSettingsView'];
/** GET /api/mail/settings: MailSettingsView and fresh_auth. */
export type MailSettingsGetView = components['schemas']['MailSettingsGetView'];
export type MailDomainView = components['schemas']['MailDomainView'];
/** A quota row as the view has it (id q-<n>; "" on a row saved before ids). */
export type MailQuotaRow = components['schemas']['MailQuotaRow'];
/** A quota row in a save (no id: a new row). */
export type MailQuotaRowInput = components['schemas']['MailQuotaRowInput'];
export type MailBounds = components['schemas']['MailBounds'];
export type MailBound = components['schemas']['MailBound'];
export type MailRelayView = components['schemas']['MailRelayView'];
/** The relay in a save (password write-only: absent keeps it, "" clears it). */
export type MailRelayInput = components['schemas']['MailRelayInput'];
export type MailPendingView = components['schemas']['MailPendingView'];
export type MailSpamView = components['schemas']['MailSpamView'];
export type MailLimits = components['schemas']['MailLimits'];
export type MailListView = components['schemas']['MailListView'];
/** GET /api/mail/settings on the people listener (a group page's Mail list, Plan 9c). */
export type GroupMailView = components['schemas']['GroupMailView'];
/** PUT /api/directory/groups/{group}/mail-list's body. */
export type GroupMailListBody = components['schemas']['GroupMailListBody'];
/** PUT /api/mail/settings's body. */
export type MailSettingsInput = components['schemas']['MailSettingsInput'];
/** PUT /api/mail/domains/{name}'s body. */
export type MailDomainBody = components['schemas']['MailDomainBody'];
/** POST /api/mail/confirm-removal's body. */
export type MailConfirmRemovalBody = components['schemas']['MailConfirmRemovalBody'];
/** GET /api/instances/{id}/ai. */
export type InstanceAIView = components['schemas']['InstanceAIView'];
/** PUT /api/instances/{id}/ai's body. */
export type InstanceAIUpdate = components['schemas']['InstanceAIUpdate'];
/** PUT /api/instances/{id}/ai's 200 answer. */
export type InstanceAIResult = components['schemas']['InstanceAIResult'];
export type CompanionView = components['schemas']['CompanionView'];
export type CompanionUpdate = components['schemas']['CompanionUpdate'];
/** POST /api/instances/{id}/ai/revoke's body. */
export type AIRevokeBody = components['schemas']['AIRevokeBody'];
/** POST /api/instances/{id}/ai/dismiss's body. */
export type AIDismissBody = components['schemas']['AIDismissBody'];
/** GET /api/ai/activity. */
export type AIActivityResponse = components['schemas']['AIActivityResponse'];
export type AccessLine = components['schemas']['AccessLine'];
/** GET /api/ai/providers. */
export type AIProvidersResponse = components['schemas']['AIProvidersResponse'];
export type ProviderView = components['schemas']['ProviderView'];
export type ProviderUse = components['schemas']['ProviderUse'];
/** A provider kind with its words and fields (GET /api/ai/providers' kinds, Plan 7e). */
export type ProviderKindView = components['schemas']['ProviderKindView'];
export type ProviderFieldSpec = components['schemas']['ProviderFieldSpec'];
/** POST and PUT /api/ai/providers…'s body: never a secret field. */
export type ModelProviderInput = components['schemas']['ModelProviderInput'];
/** POST /api/ai/providers (201) and PUT /api/ai/providers/{name}'s answers. */
export type AIProviderAdded = components['schemas']['AIProviderAdded'];
export type AIProviderSaved = components['schemas']['AIProviderSaved'];
/** PUT /api/ai/providers/{name}/secrets/{field}: its two bodies and its answer (never the value). */
export type ProviderSecretValue = components['schemas']['ProviderSecretValue'];
export type ProviderSecretClear = components['schemas']['ProviderSecretClear'];
export type ProviderSecretAnswer = components['schemas']['ProviderSecretAnswer'];
/** GET /api/ai/settings (and PUT's answer), with the bounds a save checks. */
export type AISettingsView = components['schemas']['AISettingsView'];
/** PUT /api/ai/settings's body: only what changed. */
export type AISettingsUpdate = components['schemas']['AISettingsUpdate'];
export type AIBounds = components['schemas']['AIBounds'];
export type AIBound = components['schemas']['AIBound'];
export type Alternative = components['schemas']['Alternative'];
/** PUT /api/instances/{id}/vpn-provider's body. */
export type VPNProviderBody = components['schemas']['VPNProviderBody'];
/** PUT /api/instances/{id}/vpn-static/{ip}'s body. */
export type VPNStaticBody = components['schemas']['VPNStaticBody'];
/** PUT /api/vpn/settings's body. */
export type VPNSettingsUpdate = components['schemas']['VPNSettingsUpdate'];

// Doctor, Usage and Live (Plan 5).
/** A finding's one-click fix and its parameters (DoctorFinding.fixes). */
export type FixSpec = components['schemas']['FixSpec'];
export type FixParam = components['schemas']['FixParam'];
/** A new-UI page and its label (DoctorLink.open, LiveOp.open). */
export type RouteLink = components['schemas']['RouteLink'];
/** A background operation's 202: where to poll its op record. */
export type OpAccepted = components['schemas']['OpAccepted'];
/** A doctor scan's numeric outcome (OpRecord.scan). */
export type ScanResult = components['schemas']['ScanResult'];
export type SkippedPath = components['schemas']['SkippedPath'];
/** POST /api/doctor/findings/{fp}/preview's body and answer. */
export type FixPreviewBody = components['schemas']['FixPreviewBody'];
export type FixPlan = components['schemas']['FixPlan'];
export type AssignPlan = components['schemas']['AssignPlan'];
export type UsePlan = components['schemas']['UsePlan'];
export type DiskPlan = components['schemas']['DiskPlan'];
export type PlanCounts = components['schemas']['PlanCounts'];
export type PlanCount = components['schemas']['PlanCount'];
/** POST /api/doctor/findings/{fp}/apply's body (202 OpAccepted). */
export type FixApplyBody = components['schemas']['FixApplyBody'];
/** POST /api/doctor/findings/{fp}/mute's body (204). */
export type MuteBody = components['schemas']['MuteBody'];
/** GET /api/usage/storage. */
export type StorageView = components['schemas']['StorageView'];
export type StorageRunningOp = components['schemas']['StorageRunningOp'];
export type DiskView = components['schemas']['DiskView'];
export type Reclaim = components['schemas']['Reclaim'];
export type StorageGroup = components['schemas']['StorageGroup'];
export type StorageItem = components['schemas']['StorageItem'];
export type FolderStorage = components['schemas']['FolderStorage'];
export type ImagesView = components['schemas']['ImagesView'];
export type ImageGroup = components['schemas']['ImageGroup'];
export type BackupsStorage = components['schemas']['BackupsStorage'];
/** POST /api/usage/storage/measure's body (202 OpAccepted). */
export type UsageMeasureBody = components['schemas']['UsageMeasureBody'];
/** POST /api/usage/storage/op/stop's body (202 OpRecord). */
export type UsageStopBody = components['schemas']['UsageStopBody'];
/** GET /api/usage/export.csv's view (a download link, not an API call: the answer is text/csv). */
export type UsageCSVView = NonNullable<paths['/api/usage/export.csv']['get']['parameters']['query']>['view'];
/** GET /api/live. */
export type LiveView = components['schemas']['LiveView'];
export type LivePeople = components['schemas']['LivePeople'];
export type LivePerson = components['schemas']['LivePerson'];
export type LiveImpersonation = components['schemas']['LiveImpersonation'];
export type LiveApps = components['schemas']['LiveApps'];
export type LiveApp = components['schemas']['LiveApp'];
export type LiveOpened = components['schemas']['LiveOpened'];
export type LiveOp = components['schemas']['LiveOp'];
/** What a Live op acts on (`instance` | `updates` | `doctor` | `mail` | `usage` | `folder` | `server` | `domain` | `other`). */
export type LiveTargetKind = LiveOp['target_kind'];
export type LiveSignIns = components['schemas']['LiveSignIns'];
export type LiveSignIn = components['schemas']['LiveSignIn'];
export type LiveIP = components['schemas']['LiveIP'];
export type LiveExtras = components['schemas']['LiveExtras'];
/** Access (Plan 6): GET|PUT /api/ssh/settings. */
export type SSHSettingsView = components['schemas']['SSHSettingsView'];
/** GET /api/ssh/hosts' hosts. */
export type SSHHostView = components['schemas']['SSHHostView'];
export type SSHHostNote = components['schemas']['SSHHostNote'];
/** GET /api/ssh/hostgroups' host groups. */
export type SSHHostGroupView = components['schemas']['SSHHostGroupView'];
/** A host group's stored fields as PUT takes them (its `editable`: host_certs, never no_host_certs). */
export type SSHHostGroup = components['schemas']['SSHHostGroupEditable'];
/** GET /api/ssh/grants' grants. */
export type SSHGrantView = components['schemas']['SSHGrantView'];
/** A grant as stored (the save's answer). */
export type SSHGrant = components['schemas']['SSHGrant'];
/** POST /api/ssh/grants/check; /preview's four fields too (all absent when the draft can't be checked). */
export type GrantCheck = components['schemas']['GrantCheck'];
export type AccessRow = components['schemas']['AccessRow'];
/** GET /api/ssh/delegated/grants (people listener; Plan 9g) and its delegable host groups. */
export type SSHDelegatedGrantsPage = components['schemas']['SSHDelegatedGrantsPage'];
export type SSHDelegableGroup = components['schemas']['SSHDelegableGroup'];
export type SSHGrantBody = components['schemas']['SSHGrantBody'];
export type SSHGrantDraft = components['schemas']['SSHGrantDraft'];
export type SSHCertificatesView = components['schemas']['SSHCertificatesView'];
export type IssuedRecord = components['schemas']['IssuedRecord'];
export type SSHRevokedView = components['schemas']['SSHRevokedView'];
/** GET /api/vpn/devices' devices (`manage` on a provider app's device). */
export type HostDeviceView = components['schemas']['HostDeviceView'];
/** GET /api/directory/users/{username}/signin/history. */
export type HistoryPage = components['schemas']['HistoryPage'];
export type HistoryEntry = components['schemas']['HistoryEntry'];
/** GET /api/me/ssh and /api/directory/users/{u}/ssh: the people SSH card. */
export type MySSHView = components['schemas']['MySSHView'];

// Settings → Network (Plan 7b). DomainsUnavailable (GET /api/domains' 503) is above.
/** GET /api/domains/{name}/dns and /api/dns/main (read-only: no can_fix, no can_sign). */
export type DNSPlan = components['schemas']['DNSPlan'];
export type DNSPlanItem = components['schemas']['DNSPlanItem'];
export type DNSPlanCAA = components['schemas']['DNSPlanCAA'];
/** The fail-safe ACME flip's window (until null: "until the server's next check"). */
export type CAARelaxed = components['schemas']['CAARelaxed'];
export type DNSPlanDNSSEC = components['schemas']['DNSPlanDNSSEC'];
export type DNSDS = components['schemas']['DNSDS'];
/** GET /api/domains/providers' providers: their fields, never values. */
export type DNSProvider = components['schemas']['DNSProvider'];
export type DNSCredentialField = components['schemas']['DNSCredentialField'];
/** Write-only (never answered): only ever in a request body, never cached or stored. */
export type DNSCredentials = Record<string, string>;
/** GET and PUT /api/settings/local-networks. */
export type LocalNetworksView = components['schemas']['LocalNetworksView'];
/** A local networks note (index -1: the list as a whole). */
export type LocalNetNote = components['schemas']['LocalNetNote'];

// The confirm page and the Audit page (Plan 8; contract §5.1, §15.6, §15.11).
/** GET /api/me/confirmations/{id}: the confirm page's view. */
export type ConfirmationView = components['schemas']['ConfirmationView'];
/** pending | approved | declined | consumed | expired (the view's and the decision's state). */
export type ConfirmationState = components['schemas']['ConfirmationState'];
/** POST /api/me/confirmations/{id}'s body, and its 200 / 409 {state}. */
export type ConfirmationDecision = components['schemas']['ConfirmationDecision'];
export type ConfirmationDecided = components['schemas']['ConfirmationDecided'];
/** GET /api/audit: one page; AccessLine (above) is an access item's line. */
export type AuditPage = components['schemas']['AuditPage'];
export type AuditItem = components['schemas']['AuditItem'];
export type AuditEntry = components['schemas']['AuditEntry'];
export type AuditAccess = components['schemas']['AuditAccess'];
/** Plan 9f: My apps and My AI (people listener); AccessLine (above) is an activity line. */
export type MyAppsView = components['schemas']['MyAppsView'];
export type MyApp = components['schemas']['MyApp'];
export type MyAppValue = components['schemas']['MyAppValue'];
export type MyAppEntry = components['schemas']['MyAppEntry'];
export type MyAppCredential = components['schemas']['MyAppCredential'];
export type MyAICompanion = components['schemas']['MyAICompanion'];
export type MyAITop = components['schemas']['MyAITop'];
export type MyAIView = components['schemas']['MyAIView'];
export type MyAIConnection = components['schemas']['MyAIConnection'];
export type CredentialCreated = components['schemas']['CredentialCreated'];

/**
 * Session loss detection.
 *
 * A call has lost its session when its response is:
 * 1. an opaque redirect (`response.type === 'opaqueredirect'`, a forward-auth
 *    redirect seen through `redirect: 'manual'`);
 * 2. a response whose final URL is on another origin than `location.origin`;
 * 3. a 2xx answer with a non-JSON Content-Type to an `/api/` call (a sign-in
 *    page served in place of the API);
 * 4. a `text/html` answer of any status to an `/api/` call (the API never
 *    answers HTML: group-gate's 403 "ended" page after an impersonation
 *    ends, a sign-in or proxy page). The reload shows that page at top
 *    level; its HTML is never an error message;
 * 5. a 401 of any type to an `/api/` call (forward-auth with oauth2-proxy's
 *    API routes answers 401 instead of a redirect; the Hub's own 401 means
 *    no signed-in user).
 *
 * Every case has the same outcome: the session-lost handler runs once (the
 * callback registered with onSessionLost(), or `location.reload()` when none
 * is registered), and the call rejects with SessionLostError. Callers never
 * get data from a session-lost response. Without a callback, a loss within
 * 10 s of the last such reload is refused (no reload loop): that call and
 * every later one reject with ReloadRefusedError, so pollers stop and the
 * page shows its error state. Either way a lost session is final for the
 * page: every later call rejects before the network (loseSession below).
 */
export class SessionLostError extends Error {
  constructor() {
    super('Session lost');
    this.name = 'SessionLostError';
  }
}

/** The session is lost and the page won't be reloaded again: its message says what to do. */
export class ReloadRefusedError extends SessionLostError {
  constructor() {
    super();
    this.name = 'ReloadRefusedError';
    this.message = "You're signed out and reloading didn't help. Sign in again, then retry.";
  }
}

/** true for a lost session the client is already handling (the page waits for the reload). */
export function isReloading(error: unknown): boolean {
  return error instanceof SessionLostError && !(error instanceof ReloadRefusedError);
}

let sessionLostCallback: (() => void) | null = null;
let sessionLostFired = false;
let reloadRefused = false;

export function onSessionLost(callback: () => void): void {
  sessionLostCallback = callback;
  sessionLostFired = false; // a new handler gets its own single call
  reloadRefused = false;
}

/**
 * The time of the last session-lost reload, in sessionStorage (a timestamp,
 * not a secret): a second loss within RELOAD_WINDOW of it is an error, not
 * another reload, so a page whose API keeps answering as signed out never
 * reloads without end.
 */
const RELOAD_KEY = 'pc-session-lost-reload';
const RELOAD_WINDOW = 10_000;

function reloadedRecently(): boolean {
  try {
    const at = Number(sessionStorage.getItem(RELOAD_KEY));
    const since = Date.now() - at;
    return at > 0 && since >= 0 && since < RELOAD_WINDOW;
  } catch {
    return false;
  }
}

function markReload(): void {
  try {
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // No storage: the reload still happens (no loop guard).
  }
}

/**
 * Runs the session-lost handler once; false when the reload was refused
 * (one already happened within RELOAD_WINDOW). A refusal is final for the
 * page.
 */
function fireSessionLost(after?: Promise<unknown>): boolean {
  if (reloadRefused) return false;
  if (sessionLostFired) return true;
  if (!sessionLostCallback && reloadedRecently()) {
    reloadRefused = true;
    return false;
  }
  sessionLostFired = true;

  const callback = sessionLostCallback;
  const navigate = () => {
    if (callback) {
      callback();
    } else {
      markReload();
      location.reload();
    }
  };
  // Writes still out finish first (`after`); else at once.
  if (after) void after.then(navigate);
  else navigate();
  return true;
}

/**
 * A lost session is final for the page (2026-12-28: the old page's pollers
 * kept calling after the first lost answer; each forward-auth 302 replaced
 * oauth2-proxy's single CSRF/PKCE cookie, so the sign-in callback's PKCE
 * check failed). Once a call has found the session lost, every later call
 * rejects before it reaches the network, the reads still in flight are
 * aborted (writes finish, their answers delivered), the subscribers (the
 * QueryClient, the pollers) stop, and the page navigates once (after the
 * writes, 10 s at most).
 */
let sessionLost = false;
/** The calls out now: a write's `done` settles when its fetch has settled. */
const inFlight = new Map<AbortController, { write: boolean; done: Promise<unknown> }>();
const lostListeners = new Set<() => void>();

/** true once a call has found the session lost (until the page reloads). */
export function sessionIsLost(): boolean {
  return sessionLost;
}

/** Calls `listener` once, when the session is found lost; returns the unsubscribe. */
export function subscribeSessionLost(listener: () => void): () => void {
  lostListeners.add(listener);
  return () => lostListeners.delete(listener);
}

/**
 * Tests only (the vitest setup, after each test): a fresh page's session
 * state. The page itself never un-loses its session.
 */
export function resetSessionStateForTests(): void {
  sessionLost = false;
  sessionLostFired = false;
  reloadRefused = false;
  inFlight.clear();
  hiddenAt = null;
  resumeGate = null;
}

/** The error every call gets once the session is lost. */
function lostError(): SessionLostError {
  return reloadRefused ? new ReloadRefusedError() : new SessionLostError();
}

/** How long the navigation waits for writes still out (review #149). */
const WRITE_WAIT = 10_000;

/**
 * The first lost answer: abort the reads in flight (GET, HEAD), stop the
 * subscribers, then navigate once. Writes in flight are never aborted:
 * they finish and their answers are delivered (a 202's op id, a refusal),
 * and the navigation waits for them, WRITE_WAIT at most.
 */
function loseSession(): SessionLostError {
  let after: Promise<unknown> | undefined;
  if (!sessionLost) {
    sessionLost = true;
    for (const [controller, call] of [...inFlight]) {
      if (call.write) continue;
      controller.abort();
      inFlight.delete(controller);
    }
    for (const listener of [...lostListeners]) {
      try {
        listener();
      } catch {
        // A listener's failure never keeps the page from navigating.
      }
    }
    const writes = [...inFlight.values()].map((call) => call.done);
    if (writes.length) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cap = new Promise<void>((resolve) => (timer = setTimeout(resolve, WRITE_WAIT)));
      after = Promise.race([Promise.allSettled(writes), cap]).finally(() => clearTimeout(timer));
    }
  }
  return fireSessionLost(after) ? new SessionLostError() : new ReloadRefusedError();
}

/**
 * Tab return (2026-12-28): a tab back after a long hide refetched its
 * queries at once; their expired access token made parallel oauth2-proxy
 * refreshes, and its session lock cleared the session. After a hide longer
 * than TAB_RETURN_HIDE (oauth2-proxy's cookie_refresh is 1 min), the first
 * call sends one probe of the session path and every call waits for its
 * answer, so the refresh happens once. A probe that finds the session lost
 * rejects them all (above); any other failure releases them.
 */
const TAB_RETURN_HIDE = 60_000;
const PROBE_WAIT = 15_000;
let probePath: string | null = null;
let hiddenAt: number | null = null;
let resumeGate: Promise<void> | null = null;

const docHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function checkTabReturn(): void {
  if (probePath === null || hiddenAt === null || docHidden()) return;
  const hidden = Date.now() - hiddenAt;
  hiddenAt = null;
  if (hidden <= TAB_RETURN_HIDE || resumeGate || sessionLost) return;
  const path = probePath;
  const probe = (async () => {
    try {
      const request = new Request(new URL(path, location.href).href, {
        credentials: 'same-origin',
        redirect: 'manual',
      });
      const response = await sendDetected(request);
      void response.body?.cancel().catch(() => {});
    } catch {
      // Lost: sessionLost is set and the held calls reject. Else: released.
    }
  })();
  // A probe that never answers holds nothing for longer than PROBE_WAIT.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => (timer = setTimeout(resolve, PROBE_WAIT)));
  resumeGate = Promise.race([probe, cap]).finally(() => {
    clearTimeout(timer);
    resumeGate = null;
  });
}

function onVisibility(): void {
  if (docHidden()) {
    hiddenAt ??= Date.now();
  } else {
    checkTabReturn();
  }
}

/**
 * Serialises the token refresh on tab return: `path` is the page's session
 * read (/api/session, the VPN page's /vpn/api/session), sent alone first.
 * The session layer calls it once; returns the cleanup.
 */
export function serializeTabReturn(path: string): () => void {
  probePath = path;
  hiddenAt = docHidden() ? Date.now() : null;
  if (typeof document === 'undefined') return () => {};
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    if (probePath === path) probePath = null;
    hiddenAt = null;
  };
}

/** The media type of a Content-Type value (lowercase, without parameters). */
function mediaType(contentType: string): string {
  return (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
}

/**
 * An API path: /api/…, or the VPN page's own /vpn/api/… (Plan 9g). A
 * pattern, not a path literal: the VPN export's off-VPN build check
 * (check-offvpn.mjs) refuses a quoted root path outside /vpn/.
 */
const API_PATH = /^(?:\/vpn)?\/api\//;

function isSessionLost(request: Request, response: Response): boolean {
  if (response.type === 'opaqueredirect') return true;

  if (response.url) {
    let finalOrigin: string | null = null;
    try {
      finalOrigin = new URL(response.url).origin;
    } catch {
      finalOrigin = null;
    }
    if (finalOrigin !== null && finalOrigin !== location.origin) return true;
  }

  const pathname = new URL(request.url, location.href).pathname;
  // A 401 to an API call: forward-auth's answer when oauth2-proxy treats
  // /api/ as API routes (OAUTH2_PROXY_API_ROUTES: 401, not a 302), and the
  // Hub's own 401 is only "no signed-in user". Refusals are 403.
  if (API_PATH.test(pathname) && response.status === 401) return true;
  // Otherwise only a 2xx can be oauth2-proxy's sign-in page (its 200). Any
  // other answer is the server's own: a 403 of any content type is a
  // refusal (group-gate's "needs a stronger sign-in" page on a weak session
  // included), never a lost session, and unwrap still throws it as refused;
  // HTML 4xx is an error and HTML 5xx unavailable.
  if (API_PATH.test(pathname) && response.ok && response.status !== 204) {
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (mediaType(contentType) === 'text/html') return true;
    if (contentType && !contentType.includes('application/json')) return true;
  }

  return false;
}

/**
 * The fetch openapi-fetch calls. openapi-fetch 0.13 always calls it as
 * `fetch(request, requestInitExt)`: the Request already carries the method,
 * body and Content-Type (openapi-fetch sets application/json on every
 * non-FormData body), and the second argument is undefined in a browser.
 * This adds `redirect: 'manual'` so a forward-auth redirect is visible.
 *
 * openapi-fetch sets Content-Type only when there is a body, but the Hub's
 * CSRF check refuses (415) every non-GET/HEAD request without
 * application/json, a bodiless DELETE or POST included (the old UI always
 * sent it). So every write without a Content-Type gets application/json.
 */
async function fetchWithSessionDetection(input: Request, init?: RequestInit): Promise<Response> {
  if (sessionLost) throw lostError();
  checkTabReturn();
  if (resumeGate) {
    await resumeGate;
    if (sessionLost) throw lostError();
  }
  return sendDetected(input, init);
}

/** One call through the session detection (no tab-return wait: the probe uses it directly). */
async function sendDetected(input: Request, init?: RequestInit): Promise<Response> {
  if (sessionLost) throw lostError();
  const method = input.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !input.headers.has('content-type')) {
    input.headers.set('Content-Type', 'application/json');
  }
  // Our own abort (a lost session) joined with the caller's.
  const controller = new AbortController();
  const callerSignal = init?.signal ?? input.signal;
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort(callerSignal.reason);
    else callerSignal.addEventListener('abort', () => controller.abort(callerSignal.reason), { once: true });
  }
  const write = method !== 'GET' && method !== 'HEAD';
  const pending = fetch(input, { ...init, redirect: 'manual', signal: controller.signal });
  inFlight.set(controller, { write, done: pending.catch(() => {}) });
  let response: Response;
  try {
    response = await pending;
  } catch (err) {
    if (sessionLost && !write) throw lostError();
    throw err;
  } finally {
    inFlight.delete(controller);
  }
  if (sessionLost && !write) {
    // A read lost while it was out: its answer is never used. A write's
    // answer is delivered (it ran; the caller must know how).
    void response.body?.cancel().catch(() => {});
    throw lostError();
  }
  if (isSessionLost(input, response)) {
    void response.body?.cancel().catch(() => {});
    throw loseSession();
  }

  // Check for HTML 5xx responses to /api/ calls (not a session loss, but unavailable)
  const pathname = new URL(input.url, location.href).pathname;
  if (API_PATH.test(pathname) && response.status >= 500 && response.status <= 599) {
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (mediaType(contentType) === 'text/html') {
      // Nobody reads the proxy's page: release its body. An unread body keeps
      // the request open in Chromium (its loading never finishes) until GC.
      void response.body?.cancel().catch(() => {});
      throw new ApiError(
        `The Hub isn't answering right now (HTTP ${response.status}). Try again in a moment.`,
        response.status,
        UNAVAILABLE_KIND
      );
    }
  }

  return response;
}

// Create the API client
export const api = createClient<paths>({
  baseUrl: '',
  credentials: 'same-origin',
  redirect: 'manual',
  fetch: fetchWithSessionDetection,
});

/**
 * What a synchronous OpError answer adds to its error (contract §11.7): the
 * failed op, compose's output (secrets redacted), the hint and what it
 * points at, and whether the previous state was put back.
 */
export interface OpErrorDetails {
  op?: string;
  output?: string;
  hint?: string;
  hint_action?: HintAction;
  rolled_back?: boolean;
}

/**
 * API Error class with status code, optional error kind and, for a
 * refusal that names what it concerns (contract §11.9, §13.12), its
 * `field` ("" = the form as a whole) and `code`; an OpError body's own
 * fields are in `details`.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public kind?: string,
    public field?: string,
    public code?: string,
    public details?: OpErrorDetails
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** A busy answer (kind BUSY_KIND): the running operation's id, when the record named it. */
  busyOpId?: string;

  /** An in_use refusal's users, from X-Portcullis-Error-By (contract §5.1); undefined when none. */
  by?: InUseRef[];

  /** A rule parse error's span (RuleParseError: a numeric column; end 0 when absent); undefined otherwise. */
  ruleSpan?: { column: number; end: number };
}

/** A rule text that doesn't parse (contract §9.7): 1-based byte column and the byte column just after the span. */
export type RuleParseError = components['schemas']['RuleParseError'];

/** A rule parse error's message and span, or null when err isn't one (an ApiError whose body had a numeric column). */
export function ruleErrorOf(err: unknown): { message: string; column: number; end: number } | null {
  if (!(err instanceof ApiError) || !err.ruleSpan) return null;
  return { message: err.message, column: err.ruleSpan.column, end: err.ruleSpan.end };
}

/** One user of a resource an in_use refusal names (kind: instance, core_page, template, grant, host, folder, domain, provider, server, group). */
export interface InUseRef {
  kind: string;
  id: string;
}

/** The header naming an in_use refusal's users: "kind:id,kind:id" (contract §5.1). */
const ERROR_BY_HEADER = 'X-Portcullis-Error-By';
/** A ref's kind and id, as the Hub writes them. */
export const BY_KIND = /^[a-z_]{1,20}$/;
export const BY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** True when ref's kind and id are strings the Hub could have written (BY_KIND, BY_ID). */
export function isValidRef(ref: { kind?: unknown; id?: unknown }): boolean {
  return typeof ref.kind === 'string' && typeof ref.id === 'string' && BY_KIND.test(ref.kind) && BY_ID.test(ref.id);
}
/** At most this many refs are kept; a longer header is dropped whole. */
const MAX_BY_REFS = 20;
const MAX_BY_HEADER = 1600;

/** The refs of an X-Portcullis-Error-By value: invalid ones dropped, at most 20; undefined when none is left. */
function parseBy(header: string | null): InUseRef[] | undefined {
  if (header === null || header.length > MAX_BY_HEADER) return undefined;
  const out: InUseRef[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const kind = part.slice(0, i);
    const id = part.slice(i + 1);
    if (!isValidRef({ kind, id })) continue;
    out.push({ kind, id });
    if (out.length === MAX_BY_REFS) break;
  }
  return out.length ? out : undefined;
}

/** err with the refusal headers' facts: the header kind when it has none, and by. */
function withHeaders(err: ApiError, h: RefusalHeaders): ApiError {
  if (err.kind === undefined && h.kind !== undefined) err.kind = h.kind;
  if (err.code === undefined && h.code !== undefined) err.code = h.code;
  if (h.by) err.by = h.by;
  return err;
}

/** What a refusal's headers say (contract §5.1): each only when well formed. */
interface RefusalHeaders {
  kind?: string;
  code?: string;
  by?: InUseRef[];
}

/** The header naming a refusal's machine code (contract §5.1). */
const ERROR_CODE_HEADER = 'X-Portcullis-Error-Code';
/** A well-formed refusal code. */
const ERROR_CODE = /^[a-z_]{1,32}$/;

/** The refusal headers of r, each dropped when malformed. */
function refusalHeaders(r: Response): RefusalHeaders {
  const kind = r.headers.get(ERROR_KIND_HEADER);
  const code = r.headers.get(ERROR_CODE_HEADER);
  return {
    kind: kind !== null && ERROR_KIND.test(kind) ? kind : undefined,
    code: code !== null && ERROR_CODE.test(code) ? code : undefined,
    by: parseBy(r.headers.get(ERROR_BY_HEADER)),
  };
}

const HINT_ACTIONS: ReadonlySet<string> = new Set<HintAction>(['ports', 'settings']);

/** An OpError body's fields, each only with its own type; undefined when it has none. */
function opErrorDetails(body: Record<string, unknown>): OpErrorDetails | undefined {
  const d: OpErrorDetails = {};
  if (typeof body.op === 'string' && body.op) d.op = body.op;
  if (typeof body.output === 'string' && body.output) d.output = body.output;
  if (typeof body.hint === 'string' && body.hint) d.hint = body.hint;
  if (typeof body.hint_action === 'string' && HINT_ACTIONS.has(body.hint_action))
    d.hint_action = body.hint_action as HintAction;
  if (typeof body.rolled_back === 'boolean') d.rolled_back = body.rolled_back;
  return Object.keys(d).length ? d : undefined;
}

/** The kind of a busy answer: the instance's running operation's record, never a failure of this request's op. */
export const BUSY_KIND = 'busy';

/**
 * An op record answered as the error body (a busy 409: another operation
 * runs on the instance; contract §11.7): it names op_id or running, which
 * no OpError or refusal body has.
 */
function isRecordBody(body: Record<string, unknown>): boolean {
  return typeof body.op === 'string' && ('op_id' in body || 'running' in body);
}

/** A busy answer's ApiError: what runs (its op id in details.op_id), never OpError details. */
function busyApiError(body: Record<string, unknown>, status: number): ApiError {
  const op = typeof body.op === 'string' && body.op ? body.op : 'operation';
  const err = new ApiError(
    `another operation is running: ${op}. Wait for it to end, or follow it in its progress.`,
    status,
    BUSY_KIND
  );
  if (typeof body.op_id === 'string' && body.op_id) err.busyOpId = body.op_id;
  return err;
}

/** A JSON error body's ApiError: error, error_kind, field and code (strings only), and the OpError details. */
function jsonApiError(body: Record<string, unknown>, status: number): ApiError {
  if (isRecordBody(body)) return busyApiError(body, status);
  const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
  const message = str(body.error) || 'Unknown error';
  // Only an OpError body (an error string) has OpError details.
  const details = typeof body.error === 'string' ? opErrorDetails(body) : undefined;
  const err = new ApiError(message, status, str(body.error_kind), str(body.field), str(body.code), details);
  const num = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (num(body.column)) {
    err.ruleSpan = { column: body.column as number, end: num(body.end) ? (body.end as number) : 0 };
  }
  return err;
}

/** The Hub is not responding (HTML 5xx to an /api/ call). */
export const UNAVAILABLE_KIND = 'unavailable';

/**
 * What unwrap reads of an openapi-fetch result, whatever the operation
 * and method (the union of every GET's result it took before no longer
 * accepted typed results once the Apps list schemas were added).
 */
export interface FetchResult {
  data?: unknown;
  error?: unknown;
  response: Response;
}

/**
 * Unwrap an openapi-fetch response or throw ApiError.
 *
 * Handles:
 * - Success responses (returns data)
 * - JSON {error, error_kind} responses (from Hub's JSON error format)
 * - text/plain 4xx/5xx responses (from Hub's http.Error calls), capped
 * - 204 No Content (returns undefined)
 * - Other error responses: "Request failed (HTTP n)", never the body
 */
export async function unwrap<T>(response: FetchResult): Promise<T> {
  // Success case
  if (response.data !== undefined) {
    return response.data as T;
  }

  // Check if it's a 204 No Content (no body expected)
  if (response.response && response.response.status === 204) {
    return undefined as T;
  }

  // Error case - need to determine the error type
  const httpResponse = response.response;
  if (!httpResponse) {
    throw new ApiError('No response', 0);
  }

  const status = httpResponse.status;
  const contentType = httpResponse.headers.get('content-type') || '';
  // A refusal's kind is its X-Portcullis-Error-Kind header (contract
  // §5.1), only when it is a well-formed kind (a JSON body's error_kind
  // comes first); its users are X-Portcullis-Error-By's valid refs; its
  // code X-Portcullis-Error-Code's when the body names none.
  const hdr = refusalHeaders(httpResponse);
  const kind = hdr.kind;

  // For JSON responses, try to extract {error, error_kind}
  if (contentType.includes('application/json')) {
    // The response body may have been consumed by openapi-fetch
    // Try to get it from response.error if it's a parse error
    if (response.error) {
      // Check if it's a JSON response that openapi-fetch successfully parsed
      const errorBody = response.error as any;
      if (errorBody && typeof errorBody === 'object' && ('error' in errorBody || isRecordBody(errorBody))) {
        throw withHeaders(jsonApiError(errorBody, status), hdr);
      }
      // If it's a SyntaxError (malformed JSON), report it as such
      if (errorBody instanceof SyntaxError) {
        throw new ApiError('Invalid JSON response', status);
      }
    }

    // Try to read the body if it hasn't been consumed yet
    try {
      const clone = httpResponse.clone();
      const body = await clone.json();
      if (body && typeof body === 'object' && ('error' in body || isRecordBody(body))) {
        throw withHeaders(jsonApiError(body, status), hdr);
      }
    } catch (err) {
      // Body was already consumed or invalid JSON
      if (err instanceof ApiError) {
        throw err;
      }
      // For malformed JSON with correct Content-Type, throw a parse error
      throw new ApiError('Invalid JSON response', status);
    }
  }

  // A non-JSON error: only a text/plain body (the Hub's http.Error) is a
  // message, capped; anything else is never shown (no raw HTML, XML or
  // bytes), so a generic message with the status.
  const generic = `Request failed (HTTP ${status})`;
  if (mediaType(contentType) !== 'text/plain') {
    throw new ApiError(generic, status);
  }
  // The body may have been consumed by openapi-fetch (typed as the JSON
  // Error schema, but a text body arrives as a string).
  const rawError: unknown = response.error;
  if (typeof rawError === 'string') {
    throw withHeaders(new ApiError(rawError.trim().substring(0, MAX_MESSAGE) || generic, status, kind), hdr);
  }
  let text: string;
  try {
    text = await httpResponse.clone().text();
  } catch {
    throw new ApiError('Could not read error response', status);
  }
  throw withHeaders(new ApiError(text.trim().substring(0, MAX_MESSAGE) || generic, status, kind), hdr);
}

/** The header naming a text/plain refusal's kind (contract §5.1). */
const ERROR_KIND_HEADER = 'X-Portcullis-Error-Kind';

/** A well-formed error kind. */
const ERROR_KIND = /^[a-z_]{1,40}$/;

/** The longest text/plain error body shown as a message. */
const MAX_MESSAGE = 200;

/** A requestResult call: GET without a body, or a JSON write. */
export interface RequestJSONInit {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Sent as JSON (Content-Type: application/json). */
  body?: unknown;
}

/**
 * requestResult calls an /api/ path that is not in the typed client (a
 * computed op-record or Stop path) through the same session detection as
 * `api`: redirect: 'manual', a lost session rejects with SessionLostError,
 * an HTML 5xx with the "isn't answering" ApiError. Its result is the one
 * openapi-fetch gives, for unwrap: `data` on a 2xx (a malformed JSON body
 * is an ApiError), `error` on any other status: the parsed body when it is
 * application/json and parses, else its text. A caller that treats a
 * particular answer itself (Stop's 409 with the op record) reads `error`
 * first, then hands the result to unwrap.
 */
export async function requestResult(path: string, init: RequestJSONInit = {}): Promise<FetchResult> {
  const method = init.method ?? 'GET';
  const headers = new Headers();
  const hasBody = init.body !== undefined;
  if (hasBody) headers.set('Content-Type', 'application/json');
  const request = new Request(new URL(path, location.href).href, {
    method,
    headers,
    credentials: 'same-origin',
    redirect: 'manual',
    body: hasBody ? JSON.stringify(init.body) : undefined,
  });
  const response = await fetchWithSessionDetection(request);
  const status = response.status;

  if (status === 204) {
    void response.body?.cancel().catch(() => {});
    return { response };
  }
  if (response.ok) {
    try {
      return { data: await response.json(), response };
    } catch {
      throw new ApiError('Invalid JSON response', status);
    }
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new ApiError('Could not read error response', status);
  }
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      return { error: JSON.parse(text) as unknown, response };
    } catch {
      return { error: new SyntaxError('Invalid JSON response'), response };
    }
  }
  return { error: text, response };
}

// The People list, Invite and Import CSV (Plan 9a).
/** GET /api/directory: an administrator's DirectoryView or anyone else's DirectoryPeopleView. */
export type DirectoryOverview = DirectoryView | components['schemas']['DirectoryPeopleView'];
export type CreateUserRequest = components['schemas']['CreateUserRequest'];
/** POST /api/directory/users: its invite or password is shown once, never cached. */
export type CreatedUser = components['schemas']['CreatedUser'];
export type ImportReview = components['schemas']['ImportReview'];
/** POST /api/directory/import/review's answer: the rows it read and their review. */
export type ImportReviewAnswer = components['schemas']['ImportReviewAnswer'];
export type ImportReviewRow = components['schemas']['ImportReviewRow'];
export type ImportIssue = components['schemas']['ImportIssue'];
export type ImportApplyRow = components['schemas']['ImportApplyRow'];
/** POST /api/directory/import/apply: each created row's invite is shown once, never cached. */
export type ImportApplyResult = components['schemas']['ImportApplyResult'];

// One's own Sign-in page and mail passwords (Plan 9e).
/** GET /api/me/signin: the caller's methods, certificates, apps and limits. */
export type MySignIn = components['schemas']['MySignIn'];
/** GET /api/me/mail: settings, addresses, passwords and max_passwords. */
export type MyMailView = components['schemas']['MyMailView'];
/** POST /api/me/signin/browser-certificates: shown once, never cached. */
export type BrowserCertAnswer = components['schemas']['BrowserCertAnswer'];
/** POST /api/me/mail/passwords: shown once, never cached. */
export type CreatedMailPasswordAnswer = components['schemas']['CreatedMailPasswordAnswer'];
/** POST /api/me/signin/yubikey-certificate/renew. */
export type RenewedCertAnswer = components['schemas']['RenewedCertAnswer'];

/**
 * requestJSON: requestResult, unwrapped. The answer's data, or the
 * ApiError unwrap maps (the same messages as the typed client: never a
 * raw HTML or JSON body), or SessionLostError.
 */
export async function requestJSON<T>(path: string, init: RequestJSONInit = {}): Promise<T> {
  return unwrap<T>(await requestResult(path, init));
}
