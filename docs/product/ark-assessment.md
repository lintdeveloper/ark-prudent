# Product scope: the Ark assessment

**This is the authority for what Prudent Monitoring is and must do.** It transcribes sections 1–8 of
the Ark Capital Product Engineering Technical Assessment ("Prudent Monitoring — Transaction
Monitoring and Portfolio Intelligence Platform"), with the acceptance checks drawn from it at the
end. Where any other document in this repository disagrees with this one, this one wins
([ADR-020](../adrs/ADR-020-product-scope-prudent-monitoring.md)).

## 1. Business background

Prudent Monitoring is an independent transaction monitoring and intelligence business. It enables
financial institutions and investors to monitor the commercial activities they finance, in sectors
such as agriculture, commodities trading, mining and general commerce.

Investors use the platform to track deployed capital, monitor transaction progress, verify
commercial activities, identify emerging risks, and decide on the basis of operational, financial
and market data.

Prudent independently collects, verifies and maintains transaction records on behalf of investees.
**The records belong to the investees, but are compulsorily shared with authorised investors as a
contractual condition of their investment.**

## 2. Objective

A functional, deployed MVP of the Prudent Monitoring web application.

## 3. Functional requirements

Three user types, each with a dedicated portal and appropriate access permissions.

### A. Prudent management portal (`prudent-admin-portal`)

Prudent's internal team can:

- create and manage investee profiles and transaction records on behalf of investees;
- associate transactions with the relevant investors and investees;
- record transaction values, commodities, commercial activities, timelines and expected milestones;
- record observations and findings from independent monitoring activities;
- upload supporting evidence: documents, photographs, inspection reports;
- prepare, verify and publish transaction monitoring reports;
- record capital repayments and monitor outstanding investment exposure;
- identify transaction risks and generate alerts;
- provide risk mitigation recommendations to investors and investees;
- maintain a historical record of monitoring activities and transaction performance.

### B. Investor portal (`investor-portal`)

Investors can:

- view a consolidated dashboard of their investment portfolio;
- access transaction records compulsorily shared under their investment agreements;
- monitor individual transactions and progress against agreed milestones;
- track deployed capital, principal repayments and outstanding exposure;
- access verified monitoring reports and supporting evidence published by Prudent;
- view commodity market prices relevant to their transactions;
- identify emerging portfolio and transaction risks;
- receive risk alerts and review recommendations from Prudent.

### C. Investee portal (`investee-portal`)

Investees can:

- access and view all transaction records belonging to their business;
- view monitoring reports and supporting evidence recorded by Prudent on their behalf;
- monitor operational and financial performance against agreed investment milestones;
- view outstanding financial obligations;
- review identified risks and recommendations;
- identify which investors have access to their transaction records.

The investee does **not** submit monitoring reports or verify monitoring evidence. Prudent does
both, independently.

### D. Data ownership and access control

| Party    | Responsibility                                                          |
| -------- | ----------------------------------------------------------------------- |
| Investee | Ownership of the underlying transaction records                         |
| Prudent  | Independent data collection, verification, record management, reporting |
| Investor | Contractually mandated access and investment oversight                  |

- Investors may access **only** records associated with their investments.
- Investees may access **only** records belonging to their businesses.
- An investee **cannot unilaterally revoke** an investor's authorised access while the relevant
  contractual obligations remain in effect.
- These distinctions must be reflected in both the architecture and the access-control mechanisms.

## 4. Commodity pricing and market intelligence

**Mandatory:**

- at least one functional external commodity-pricing integration;
- commodity prices associated with the relevant transactions;
- market prices displayed with currencies and units of measurement;
- data sources and last-updated timestamps displayed;
- appropriate handling of unavailable or outdated market data.

**Desirable:** historical price charts and trends; multiple market-data sources; prevailing prices
compared with procurement and projected selling prices; estimated profitability and margins;
commodity price exposure; automated alerts on adverse price movements.

Data sources are ours to identify. Simulated prices may supplement unavailable market data **but
must be clearly identified as simulated**.

## 5. Sample data (fictional)

| Investee          | Investor   | Commodity | Capital deployed | Principal repaid |
| ----------------- | ---------- | --------- | ---------------- | ---------------- |
| Alpha Commodities | Investor A | Sesame    | ₦100m            | ₦20m             |
| Horizon Trading   | Investor A | Soybeans  | ₦50m             | ₦0               |
| Meridian Minerals | Investor B | Lithium   | ₦60m             | ₦10m             |

For Alpha Commodities: expected procurement 100 t, verified actual procurement 80 t, outstanding
principal ₦80m, procurement deviation alert threshold 10%. The application must **automatically**
identify the 20% shortfall and raise a risk alert.

Initial outstanding exposure: **Investor A ₦130m**, **Investor B ₦50m**. All financial and
operational metrics are **calculated, never hard-coded**.

## 6. Required end-to-end workflow

1. Prudent creates a transaction record on behalf of an investee and assigns the relevant investor.
2. Prudent sets the expected commercial activities, financial obligations and milestones.
3. Prudent conducts a monitoring exercise and records its findings, with supporting evidence.
4. Prudent reviews, verifies and publishes the monitoring report.
5. Published information automatically updates both the investee's and the investor's dashboards.
6. The application detects a material deviation from expected performance and automatically raises
   a risk alert.
7. Prudent records recommendations and mitigation actions, visible to both parties.
8. Prudent records a principal repayment, which automatically updates outstanding exposure.

- Draft monitoring records and verified, published records are distinct.
- **Unverified information never affects verified performance metrics and is never published to
  investors.**
- Published records have a traceable history of creation, verification and later amendments.

## 7. Technical requirements

Full-stack with persistent storage · authentication and role-based access control · secure
separation of data across investors and investees · a working external data integration · dynamic
financial and operational calculations · automated risk identification on predefined conditions ·
input validation and error handling · basic activity tracking and auditability · an intuitive,
professional, responsive UI · basic tests of the critical workflows · deployment to an accessible
online environment.

## 8. Scope and priorities

An enterprise-grade production system is not expected. In priority order: functional completeness,
working end-to-end workflows, data integrity and security, commercial usefulness, user experience,
sound technical decisions. It must be testable by real users, not static screens or simulated
workflows. Advanced analytics, comprehensive test suites and broad market coverage are secondary.

**Evaluation weights:** functional completeness 25% · execution speed, initiative and
prioritisation 20% · architecture and security 15% · product thinking and UX 15% · external data and
market intelligence 10% · QA and testing 5% · effective use of AI 5% · deployment and docs 5%.

## Acceptance checks derived from the above

Each becomes an automated test when its feature is built.

| #   | Check                                                                                                                                   | Source   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| A1  | Investor A's outstanding exposure computes to ₦130m and Investor B's to ₦50m from the seeded data                                       | §5       |
| A2  | Publishing Alpha's report with 80 t verified against 100 t expected raises a procurement-shortfall alert (20% > 10%)                    | §5, §6.6 |
| A3  | A draft report changes no investor-visible metric and is not readable by the investor or investee                                       | §6       |
| A4  | Investor B cannot read any of Investor A's transactions, reports, evidence or alerts (and vice versa)                                   | §3D      |
| A5  | An investee sees only its own transactions, and sees which investors have access to them                                                | §3C, §3D |
| A6  | An investee has no action that removes an investor's access while the obligation is open                                                | §3D      |
| A7  | Recording a principal repayment reduces outstanding exposure on both dashboards                                                         | §6.8     |
| A8  | A published report shows who created, verified and amended it, and when                                                                 | §6       |
| A9  | Commodity prices show source, currency, unit and last-updated time; stale or simulated data is labelled                                 | §4       |
| A10 | Recommendations recorded by Prudent are visible to both the investor and the investee                                                   | §6.7     |
| A11 | Prudent creates investee and investor profiles and corrects or amends a transaction's terms; both parties see every change, old and new | §3A      |
