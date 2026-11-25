/**
 * Errors that are safe to show to the model. Anything else is replaced by a
 * generic message before it leaves the server, so stack traces, file paths
 * and credentials never reach a tool result.
 */
export class ToolError extends Error {
	/** Machine-readable code, also written to the audit log. */
	readonly code: string;
	/** HTTP status from WordPress, when the error came from a site. */
	readonly status?: number;

	constructor( code: string, message: string, status?: number ) {
		super( message );
		this.name = 'ToolError';
		this.code = code;
		if ( status !== undefined ) {
			this.status = status;
		}
	}
}

/** Converts anything thrown into a ToolError with a message fit for the model. */
export function toToolError( error: unknown ): ToolError {
	if ( error instanceof ToolError ) {
		return error;
	}
	return new ToolError(
		'internal_error',
		'The Pressley MCP server hit an unexpected problem and did nothing further. Try again; if it keeps happening, the operator can check the server log.',
	);
}
