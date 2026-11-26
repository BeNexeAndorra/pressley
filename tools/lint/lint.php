<?php
/**
 * Syntax check for every PHP file of the plugin, run with the PHP of
 * WordPress Playground (no local PHP needed):
 *
 *   npm run lint:php            # PHP 8.1, the minimum the plugin supports
 *
 * token_get_all() with TOKEN_PARSE runs the real PHP parser and throws on
 * any syntax error, so this is equivalent to `php -l` for each file.
 */

$root  = '/plugin';
$files = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $root, FilesystemIterator::SKIP_DOTS ) );
$count = 0;
$fails = 0;
foreach ( $files as $file ) {
	$path = $file->getPathname();
	if ( ! str_ends_with( $path, '.php' ) || str_contains( $path, '/node_modules/' ) ) {
		continue;
	}
	++$count;
	try {
		token_get_all( file_get_contents( $path ), TOKEN_PARSE );
	} catch ( ParseError $error ) {
		++$fails;
		echo 'FAIL ', substr( $path, strlen( $root ) + 1 ), ':', $error->getLine(), ' ', $error->getMessage(), "\n";
	}
}
echo "PHP ", PHP_VERSION, ": {$count} files checked, {$fails} with syntax errors\n";
exit( $fails ? 1 : 0 );
