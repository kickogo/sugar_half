# Account profile and phone-binding candidate

This separately staged candidate adds optional profile data and official one-time WeChat phone authorization without changing the 2026-12-28 read-only accountService PostgreSQL baseline or its SQL snapshot.

Run npm run check:account for the isolated candidate contract checks. npm run build:account validates and stages index.js, core.js, and package.json under the versioned local build directory. It does not upload or deploy the bundle.

Existing profile fields are retained. Optional profile writes accept gender, birthday, birthdayCalendar, region, and recommendations. Phone binding uses only cloud.openapi.phonenumber.getPhoneNumber with WeChat's single-use getPhoneNumber code. The phone is stored as owner-scoped server data. The client receives only a masked projection. Authorizing WeChat phone-number access must be configured and verified in an isolated CloudBase environment before activation.

The active PostgreSQL RPC source and its users schema remain frozen. This CloudBase function candidate is not active until a PostgreSQL schema/API migration is separately reviewed, tested and released. Keep it separate from the current mini-program accountService route until then.
