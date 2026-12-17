# Incident Response Runbook - Web Platform

Document owner: SRE Team | Version 4.1 | Last reviewed: 2026-06-05 | Classification: Internal

## 1. Purpose

This runbook describes how the web platform on-call engineer triages and escalates production incidents affecting AEM 6.5 (AMS), AEMaaCS and Edge Delivery Services sites.

## 2. Severity definitions

| Severity | Definition | Response target |
| --- | --- | --- |
| SEV1 | Multiple applications or a Critical application unavailable | 15 minutes |
| SEV2 | Single High application degraded or unavailable | 30 minutes |
| SEV3 | Partial degradation, workaround available | 4 hours |

## 3. Scenario: Shared Dispatcher unavailable

The shared dispatcher farm **disp-shared-01** (farm `shared_publish_farm`) fronts the publish tier of Global Commerce Portal, Brand Experience Hub, Customer Support Center. Loss of the farm is automatically a SEV1 because it affects 16 production websites in NA, EMEA, APAC.

1. Confirm the alert from monitor MON-901 (Dispatcher health - disp-shared-01) and check GlobalEdge origin health (MON-903).
2. Check Apache and dispatcher logs on disp-shared-01a.aurelian.example.net, disp-shared-01b.aurelian.example.net, disp-shared-01c.aurelian.example.net.
3. If two or more hosts are unhealthy, enable the CDN "serve stale" rule for all 16 hostnames.
4. Engage AMS via a P1 support case and page the Platform Engineering on-call.
5. Notify business owners of Global Commerce Portal, Brand Experience Hub, Customer Support Center.
6. There is no secondary farm; restoration requires rebuilding hosts from the golden image (estimated 3-4 hours).

## 4. Scenario: Partner Extranet unavailable

Partner Extranet (BAID-10733) runs on dedicated dispatcher disp-partner-02. Alerts for this farm route to the legacy Web Ops mailbox; check the alert delivery evidence if no acknowledgement is recorded.

## 5. Scenario: Certificate expiry

Expired certificates surface as TLS errors at the CDN. Look up the certificate owner in the certificate inventory, request emergency renewal from Security Engineering and deploy via the CDN portal.

## 6. Escalation contacts

| Role | Name | Contact | Hours |
| --- | --- | --- | --- |
| Platform Engineering on-call | Rotating | pager:platform-oncall | 24x7 |
| Platform Engineering lead | Sofia Lindgren | sofia.lindgren@aurelian.example.com, +1-555-0142 | Business hours |
| Commerce Web lead (Global Commerce Portal) | Marcus Feld | marcus.feld@aurelian.example.com, +1-555-0117 | 24x7 for SEV1 |
| Brand Web lead (Brand Experience Hub) | Tomasz Nowicki | tomasz.nowicki@aurelian.example.com | Business hours |
| Support Web lead (Customer Support Center) | Kenji Watanabe | kenji.watanabe@aurelian.example.com | Business hours |
| Partner Extranet | Ana Sousa | ana.sousa@aurelian.example.com | Business hours |
| Security Operations | SOC duty officer | soc@aurelian.example.com, +1-555-0199 | 24x7 |
| AMS (vendor) | Customer Success Engineer | Vendor support portal, P1 case | 24x7 |

## 7. Communications

SEV1 incidents require a status page update within 30 minutes and an incident bridge. Post-incident review within 10 business days.
