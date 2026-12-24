import { Pool, types } from 'pg';

// 'YYYY-MM-DD' as stored. The driver's default is a Date at local midnight, which can shift the day.
types.setTypeParser(types.builtins.DATE, (value) => value);

/** bigint columns stay strings, matching the ids in the API. numeric also arrives as a string. */
export const createPool = (connectionString: string): Pool => new Pool({ connectionString });
