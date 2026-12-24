# Permissions

Permissions of the staff schema and REST API, with the system roles that have them by default. "Own" means only records the person is assigned to. For warehouses, "own" means the vehicles whose driver is the person's employee. Analytics and reports show each role only its own area, as in [multi-tenancy](../multi-tenancy.md#access-inside-a-company).

API keys can also have `events.read`, which no role has. It opens `GET /v1/events`. The permissions that a key can never have are in [V1-B4](../milestones/v1.0/backend.md#v1-b4-public-api).

The portal, account and operator schemas do not use these roles. Their access values are `public` (no sign-in), `customer`, `account` (any signed-in staff login), `operator`, and `operator.*` for restricted operator actions.

| Permission | Default roles | GraphQL operations |
|---|---|---|
| `ai.manage` | Owner, Admin, Operations | `aiAgentSave`, `aiAgentTry`, `evaluationRuns`, `voiceSettingsSave`, `customTools`, `agentTestCases`, `customToolSave`, `agentTestCaseSave`, `agentEvaluate`, `agentPublish` |
| `ai.read` | Owner, Admin, Operations | `aiAgents`, `aiRuns`, `aiResults`, `voiceSettings` |
| `analytics.export` | Owner, Admin | `biCredentials`, `biCredentialCreate`, `biCredentialRevoke` |
| `analytics.manage` | Owner, Admin, Operations, Finance | `reportSave`, `scenarioSave` |
| `analytics.read` | Owner, Admin, Operations, Finance, HR | `metricDefinitions`, `metrics`, `reports`, `metricAsk`, `reportGenerate`, `explainChange`, `forecast`, `scenarios` |
| `anomaly.manage` | Owner, Admin, Operations, Finance | `anomalyAcknowledge`, `anomalyAct`, `anomalyDismiss` |
| `anomaly.read` | Owner, Admin, Operations, Finance | `anomalies` |
| `api.manage` | Owner, Admin | `apiKeys`, `webhookEndpoints`, `webhookDeliveries`, `apiKeyCreate`, `apiKeyRevoke`, `webhookEndpointSave`, `webhookEndpointDelete`, `webhookSecretRenew`, `webhookReplay` |
| `approval.decide` | Owner, Admin, Operations, Finance | `approvalDecide` |
| `approval.read` | Owner, Admin, Operations, Finance | `approvals` |
| `assistant.use` | Owner, Admin, Operations, Finance, HR | `assistantAsk` |
| `audit.manage` | Owner, Admin | `logStreamSave` |
| `audit.read` | Owner, Admin | `auditLog`, `logStreams` |
| `billing.manage` | Owner | `planChangePreview`, `planPurchase`, `planChange`, `subscriptionCancel`, `subscriptionCancelRevert`, `billingPortalOpen` |
| `billing.read` | Owner | `subscription`, `plans` |
| `catalog.manage` | Owner, Admin, Operations | `catalogItemSave`, `catalogItemArchive`, `priceListSave`, `taxRateSave`, `catalogCategorySave`, `skillSave`, `serviceAreaSave`, `checklistTemplateSave` |
| `catalog.read` | All | `catalogItems`, `catalogItem`, `priceLists`, `taxRates`, `pricing`, `catalogCategories`, `skills`, `serviceAreas`, `checklistTemplates` |
| `channel.manage` | Owner, Admin, Operations | `widgetSave`, `smsNumberRequest`, `emailChannelSave`, `voiceNumberConnect`, `messengerConnect`, `messageTemplateSubmit` |
| `channel.read` | Owner, Admin, Operations | `channels`, `messageTemplates` |
| `conversation.read` | Owner, Admin, Operations | `conversations`, `conversation`, `messages`, `conversationUpdated`, `messageAdded`, `voiceCalls`, and `aiResults` with `ai.read` |
| `conversation.reply` | Owner, Admin, Operations | `conversationAccept`, `messageSend`, `messageAddInternal`, `conversationReturnToAi`, `conversationResolve`, `conversationSpam`, `conversationLinkCustomer`, `replySuggestions`, `aiFeedback` |
| `customer.manage` | Owner, Admin, Operations, Specialist (own) | `customerSave`, `customerArchive`, `customerMerge`, `customerImport`, `tagSave`, `consentSet`. `customerMerge` and `customerImport` need the range "all", as in [PILOT-B9](../milestones/pilot/backend.md#pilot-b9-import-and-clean-records) |
| `customer.privacy` | Owner, Admin | `customerExport`, `customerAnonymise` |
| `customer.read` | Owner, Admin, Operations, Finance, Specialist (own) | `customers`, `customer`, `customerTimeline`, `tags`, `importJob`, `consents`, `customerMessages` |
| `delivery.manage` | Owner, Admin, Operations | `deliveryZoneSave`, `deliveryPlan`, `deliveryConfirm`, `deliveryReassign`, `deliveryReschedule`, `deliveryCancel` |
| `delivery.read` | Owner, Admin, Operations, Specialist (own) | `deliveryZones`, `deliveries` |
| `employee.manage` | Owner, Admin, HR | `employeeSave`, `employeeSkillsSet` |
| `employee.read` | Owner, Admin, Operations, HR, Specialist (own) | `employees` |
| `file.manage` | Owner, Admin, Operations, Finance, HR, Specialist (own) | `uploadCreate`, `attachmentAdd`, `attachmentRemove` |
| `file.read` | Owner, Admin, Operations, Finance, HR, Specialist (own) | `attachments` |
| `finance.approve` | Owner, Admin, Finance | `expenseApprove` |
| `finance.manage` | Owner, Admin, Finance | `expenseSave`, `financeCategorySave`, `budgetSave`, `bankMatch` |
| `finance.read` | Owner, Admin, Finance | `expenses`, `financeCategories`, `departments`, `budgets`, `bankTransactions`, `cashFlow` |
| `hiring.manage` | Owner, Admin, HR | `vacancySave`, `vacancyClose`, `candidateMove`, `candidateHire` |
| `hiring.read` | Owner, Admin, HR | `vacancies`, `candidate` |
| `history.read` | Owner, Admin, Operations, Finance, HR, Specialist (own) | `history` |
| `integration.manage` | Owner, Admin | `stripeConnect`, `integrationConnect`, `integrationDisconnect`, `integrationSettingsSave`, `syncRetry`, `syncResolve`, `workflowSecretSave`, `syncPreview`, `fieldMappingsSave`, `syncStart` |
| `integration.read` | Owner, Admin | `integrationConnections`, `integrationProviders`, `integrationOptions`, `syncCounts`, `workflowSecrets`, `syncItems`, `syncLog`, `fieldMappings`, `reconciliationReports` |
| `invoice.issue` | Owner, Admin, Finance | `invoiceIssue`, `invoiceSend` |
| `invoice.manage` | Owner, Admin, Finance | `invoiceSave`, `invoiceDiscard`, `invoiceRemind`, `paymentAllocate` |
| `invoice.read` | Owner, Admin, Operations, Finance, Specialist (own) | `invoices`, `invoice` |
| `invoice.void` | Owner, Admin, Finance | `invoiceVoid`, `invoiceWriteOff`, `creditNoteIssue` |
| `knowledge.manage` | Owner, Admin, Operations | `knowledgeUpload`, `knowledgeApprove`, `knowledgeReject`, `knowledgeWithdraw`, `knowledgeRetry` |
| `knowledge.read` | Owner, Admin, Operations | `knowledgeDocuments`, `knowledgeSearch` |
| `lead.manage` | Owner, Admin, Operations, Specialist (own) | `leadSave`, `leadMove`, `leadContact`, `leadQualify`, `leadLose`, `leadDisqualify`, `leadReopen` |
| `lead.read` | Owner, Admin, Operations, Finance, Specialist (own) | `leads`, `lead`, `leadSources`, `pipelines` |
| `location.manage` | Owner, Admin | `locationSave`, `locationArchive` |
| `location.read` | All | `locations` |
| `marketing.manage` | Owner, Admin, Operations | `segmentSave`, `campaignSave`, `campaignDraftText`, `campaignTestSend`, `surveySave` |
| `marketing.read` | Owner, Admin, Operations | `segments`, `segmentPreview`, `campaigns`, `campaign`, `channelReturns`, `surveys`, `surveyResponses`, `predictions` |
| `marketing.send` | Owner, Admin, Operations | `campaignSchedule`, `campaignStop`, `adBudgetSet`, `adCampaignPause` |
| `member.manage` | Owner, Admin | `memberInvite`, `memberReinvite`, `memberInvitationRevoke`, `memberRoleSet`, `memberSuspend`, `memberRestore`, `memberRemove`, `roleSave`, `roleDelete` |
| `member.read` | Owner, Admin | `members`, `roles`, `permissionCatalog` |
| `note.manage` | Owner, Admin, Operations, Finance, HR, Specialist (own) | `noteAdd` |
| `note.read` | Owner, Admin, Operations, Finance, HR, Specialist (own) | `notes` |
| `order.cancel` | Owner, Admin, Operations | `orderCancel` |
| `order.manage` | Owner, Admin, Operations, Specialist (own) | `orderCreate`, `orderUpdate`, `orderConfirm`, `orderDecline`, `orderHold`, `orderRelease`, `orderRework`, `orderCustomerCancel`, `quickSale` |
| `order.read` | Owner, Admin, Operations, Finance, Specialist (own) | `orders`, `order` |
| `payment.collect` | Owner, Admin, Finance, Specialist (own) | `paymentRecordOffline`, `paymentCancel`, `terminalPaymentStart` |
| `payment.read` | Owner, Admin, Operations, Finance, Specialist (own) | `payments`, `payment` |
| `payment.refund` | Owner, Admin, Finance | `paymentReturned`, `paymentRefund` |
| `production.check` | Owner, Admin, Operations | `productionCheckPass`, `productionCheckFail` |
| `production.manage` | Owner, Admin, Operations | `recipeSave`, `productionPlan`, `productionReschedule`, `productionRelease`, `productionCancel` |
| `production.perform` | Owner, Admin, Operations, Specialist (own) | `productionStart`, `productionStepRecord`, `productionPause`, `productionResume` |
| `production.read` | Owner, Admin, Operations, Finance, Specialist (own) | `recipes`, `productionOrders` |
| `purchase.approve` | Owner, Admin, Operations | `purchaseOrderApprove`, `purchaseOrderReject` |
| `purchase.manage` | Owner, Admin, Operations | `supplierSave`, `purchaseOrderSave`, `purchaseOrderSubmit`, `purchaseOrderConfirm`, `purchaseOrderCloseShort`, `purchaseOrderCancel` |
| `purchase.read` | Owner, Admin, Operations, Finance | `suppliers`, `purchaseOrders`, `purchaseOrder` |
| `quote.approve` | Owner, Admin, Operations | `quoteApprove`, `quoteReject` |
| `quote.manage` | Owner, Admin, Operations, Specialist (own) | `quoteSave`, `quoteSubmit`, `quoteRevise`, `quoteWithdraw`, `quoteAccept`, `quoteDraftSuggest` |
| `quote.read` | Owner, Admin, Operations, Finance, Specialist (own) | `quotes`, `quote` |
| `report.export` | Owner, Admin, Operations, Finance, HR | `reportExportCsv` |
| `report.read` | Owner, Admin, Operations, Finance, HR | `ownerDashboard`, `basicReport`, `reportRecords` |
| `route.manage` | Owner, Admin, Operations | `routeOptimize`, `routeReorder` |
| `route.read` | Owner, Admin, Operations | `routes`, `positionsChanged` |
| `schedule.manage` | Owner, Admin, Operations | `appointmentHold`, `appointmentConfirm`, `appointmentReschedule`, `appointmentReassign`, `appointmentCancel`, `reservationHold` |
| `schedule.read` | Owner, Admin, Operations, HR, Specialist (own) | `appointments`, `appointment`, `slots`, `timeOff`, `scheduleChanged`, `shifts`, `checklistResult`, `resources`, `occupancy`, `resourceSlots` |
| `self.manage` | All | `notificationRead`, `notificationPreferenceSet`, `deviceRegister`, `deviceRemove`, `shiftSwapRequest`, `timeOffRequest`, `clockIn`, `clockOut` |
| `self.read` | All | `me`, `notifications`, `notificationReceived`, `notificationPreferences`, `devices`, `search` |
| `shift.approve` | Owner, Admin, HR | `timesheetApprove` |
| `shift.manage` | Owner, Admin, HR | `timeOffSave`, `timeOffDelete`, `shiftSave`, `shiftDelete`, `timeOffImpact`, `shiftPlanApply`, `shiftSwapDecide`, `timeOffDecide` |
| `shift.read` | Owner, Admin, Operations, HR, Specialist (own) | `shiftTemplates`, `timesheets` |
| `sso.manage` | Owner, Admin | `ssoConnection`, `ssoConnectionSave`, `ssoDomainCheck`, `ssoEnforce`, `scimTokenCreate` |
| `stock.manage` | Owner, Admin, Operations | `warehouseSave`, `reorderRuleSet`, `stockCountStart`, `stockCountPost` |
| `stock.move` | Owner, Admin, Operations, Specialist (own) | `stockMove`, `stockCountRecord`, `purchaseOrderReceive`. `stockMove` with `ADJUSTMENT` or `DEFECT` also needs `stock.manage` |
| `stock.read` | Owner, Admin, Operations, Finance, Specialist (own) | `warehouses`, `stockLevels`, `stockMovements`, `itemByBarcode` |
| `support.manage` | Owner, Admin | `supportGrants`, `supportGrantApprove`, `supportGrantRevoke` |
| `task.manage` | Owner, Admin, Operations, Finance, HR, Specialist (own) | `taskSave`, `taskComplete` |
| `task.read` | Owner, Admin, Operations, Finance, HR, Specialist (own) | `tasks` |
| `tenant.close` | Owner | `tenantClose`, `tenantCloseCancel`, `tenantSettingSet` of `messages.send` and `receipts.send` |
| `tenant.export` | Owner, Admin | `dataExports`, `tenantExport` |
| `tenant.manage` | Owner, Admin | `tenantSettingSet`, `leadSourceSave`, `pipelineSave`, `customFieldSave`, `brandingSave`, `resourceSave`, `departmentSave`, `tagDelete`, `exampleDataAdd`, `exampleDataRemove`, `industryTemplateApply`, `modulesSet`, `customDomains`, `emailDomains`, `customDomainAdd`, `customDomainCheck`, `customDomainRemove`, `emailDomainAdd` |
| `tenant.read` | All | `tenant`, `settings`, `onboarding`, `customFields`, `branding`, `industryTemplates` |
| `work.perform` | Owner, Admin, Operations, Specialist (own) | `appointmentDepart`, `appointmentArrive`, `appointmentStart`, `appointmentFinish`, `appointmentReturnNeeded`, `appointmentCustomerAbsent`, `workSync`, `positionsReport`, `checklistSubmit`, `deliveryDepart`, `deliveryArrive`, `deliveryStart`, `deliveryFinish`, `deliveryReturn`, `deliveryCustomerAbsent` |
| `workflow.manage` | Owner, Admin, Operations | `workflowRunCancel`, `workflowRunRetry`, `workflowSave`, `workflowFromTemplate`, `workflowTest`, `workflowPublish`, `workflowEnable`, `workflowHookRenew` |
| `workflow.read` | Owner, Admin, Operations | `workflowRuns`, `workflowRun`, `workflows`, `workflow`, `workflowTemplates`, `workflowCatalog` |
| `workflow.run` | Owner, Admin, Operations | `workflowTrigger` |
