# @lurad/log

The logger for Lurad's Node services. Each record is one JSON line on stderr (stdout stays free
for a service's machine-readable output, such as its ready line). Fields named like secrets
(`token`, `key`, `password`, `secret`, `authorization`, ...) are replaced with `[redacted]`
before writing, at any depth, so a careless call cannot log one.

```ts
import { createLogger } from '@lurad/log';

const log = createLogger('lab-controller');
log.info('lab created', { labId, exercise });
```

`LURAD_LOG_LEVEL` (`debug`, `info`, `warn`, `error`; default `info`) sets the threshold.
