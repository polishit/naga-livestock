import { z, ZodIssueCode } from 'zod';

/**
 * Plain words for the checks that have no message of their own ("Keep it under 2,000 letters"
 * instead of "String must contain at most 2000 character(s)"). "Required" stays as it is.
 */
z.setErrorMap((issue, ctx) => {
  const n = (x: number | bigint) => Number(x).toLocaleString('en-US');
  switch (issue.code) {
    case ZodIssueCode.too_big:
      if (issue.type === 'string') return { message: `Keep it under ${n(issue.maximum)} letters` };
      if (issue.type === 'number') return { message: `Must be ${n(issue.maximum)} or less` };
      if (issue.type === 'array') return { message: `Choose up to ${n(issue.maximum)}` };
      break;
    case ZodIssueCode.too_small:
      if (issue.type === 'string')
        return {
          message: Number(issue.minimum) <= 1 ? 'Required' : `Write at least ${n(issue.minimum)} letters`,
        };
      if (issue.type === 'number') return { message: `Must be at least ${n(issue.minimum)}` };
      if (issue.type === 'array')
        return {
          message: Number(issue.minimum) <= 1 ? 'Choose at least one' : `Choose at least ${n(issue.minimum)}`,
        };
      break;
    case ZodIssueCode.invalid_type:
      if (issue.received === 'undefined' || issue.received === 'null') return { message: 'Required' };
      if (issue.expected === 'number') return { message: 'Enter a number' };
      break;
    case ZodIssueCode.invalid_string:
      if (issue.validation === 'email') return { message: 'Enter a valid email address' };
      break;
    case ZodIssueCode.invalid_enum_value:
      return { message: 'Choose one from the list' };
  }
  return { message: ctx.defaultError };
});
