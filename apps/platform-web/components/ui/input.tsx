import * as React from 'react';
import {cn} from '../../lib/utils';
export function Input({className,...props}: React.ComponentProps<'input'>){return <input data-slot="input" className={cn('h-9 w-full rounded-md border bg-background px-3 py-1 text-sm placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',className)} {...props}/>;}
