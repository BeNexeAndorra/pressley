<?php
/**
 * SEO titles, descriptions and indexing, through Yoast SEO or Rank Math.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Differ;
use Pressley\Guard;
use Pressley\Html_Guard;
use Pressley\Site_Detector;
use Pressley\Snapshots;
use WP_Error;
use WP_Post;
use WP_Query;

defined( 'ABSPATH' ) || exit;

/**
 * seo-get, seo-update and seo-audit.
 *
 * Both plugins keep their per-page settings in post meta, so every field is
 * copied on its own (a "meta" snapshot) before it is written, and Undo puts
 * back exactly that field. Values are plain text; the plugins' own template
 * variables (%%title%%, %title%) are kept as they are.
 */
final class Seo_Tools extends Tools {

	public const TITLE_MIN       = 30;
	public const TITLE_MAX       = 60;
	public const DESCRIPTION_MIN = 120;
	public const DESCRIPTION_MAX = 158;

	/**
	 * Post meta keys per plugin (checked against Yoast SEO 26–29 and Rank Math 1.0.2xx).
	 *
	 * Yoast stores the noindex choice as "1" (noindex), "2" (index) or nothing
	 * (post type default); Rank Math stores a robots array such as
	 * array( 'noindex', 'nofollow' ), and its focus keyword as a comma-separated
	 * list whose first entry is the main one.
	 */
	private const KEYS = array(
		'yoast'    => array(
			'title'               => '_yoast_wpseo_title',
			'description'         => '_yoast_wpseo_metadesc',
			'focus_keyphrase'     => '_yoast_wpseo_focuskw',
			'noindex'             => '_yoast_wpseo_meta-robots-noindex',
			'canonical'           => '_yoast_wpseo_canonical',
			'social_title'        => '_yoast_wpseo_opengraph-title',
			'social_description'  => '_yoast_wpseo_opengraph-description',
			'twitter_title'       => '_yoast_wpseo_twitter-title',
			'twitter_description' => '_yoast_wpseo_twitter-description',
		),
		'rankmath' => array(
			'title'               => 'rank_math_title',
			'description'         => 'rank_math_description',
			'focus_keyphrase'     => 'rank_math_focus_keyword',
			'noindex'             => 'rank_math_robots',
			'canonical'           => 'rank_math_canonical_url',
			'social_title'        => 'rank_math_facebook_title',
			'social_description'  => 'rank_math_facebook_description',
			'twitter_title'       => 'rank_math_twitter_title',
			'twitter_description' => 'rank_math_twitter_description',
		),
	);

	/**
	 * Names of the plugins, as people know them.
	 */
	private const NAMES = array(
		'yoast'    => 'Yoast SEO',
		'rankmath' => 'Rank Math',
	);

	/**
	 * Errors raised by the SEO plugin during this request (development sites only).
	 *
	 * @var string[]
	 */
	private static array $debug = array();

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'seo-get',
				'label'       => 'Read SEO settings',
				'description' => 'Reads the SEO settings of a page, post or product from the active SEO plugin (Yoast SEO or Rank Math): SEO title, meta description, focus keyphrase, canonical URL, whether it is hidden from search engines and the social sharing titles. "effective" shows the title and description search engines actually get, after the plugin fills in its templates. "issues" lists length problems (title up to 60 characters, description 120–158).',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'id' => self::integer( 'Page, post or product ID.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'get_seo' ),
			),
			array(
				'name'        => 'seo-update',
				'label'       => 'Update SEO settings',
				'description' => 'Changes the SEO title, meta description, focus keyphrase, canonical URL or search-engine visibility of a page, post or product in the active SEO plugin. Pass only the fields to change; pass "" to clear a field so the plugin falls back to its default template. Plain text only: HTML is refused. Titles may use the plugin\'s variables (Yoast: %%title%% %%sep%% %%sitename%%; Rank Math: %title% %sep% %sitename%). Aim for a title of at most 60 characters and a description of 120–158 characters. Each field can be undone.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'              => self::integer( 'Page, post or product ID.' ),
					'title'           => array_merge( self::string( 'New SEO title, or "" for the default template.' ), array( 'maxLength' => 300 ) ),
					'description'     => array_merge( self::string( 'New meta description, or "" to remove it.' ), array( 'maxLength' => 600 ) ),
					'focus_keyphrase' => array_merge( self::string( 'New focus keyphrase, or "" to remove it. Rank Math: this is only the main keyphrase, it cannot contain a comma, the secondary keyphrases are kept, and "" makes the first secondary keyphrase (if any) the main one.' ), array( 'maxLength' => 191 ) ),
					'canonical'       => array_merge( self::string( 'Full canonical URL starting with https:// (or http://), or "" to use the page\'s own address.' ), array( 'maxLength' => 2000 ) ),
					'noindex'         => self::boolean( 'true hides the page from search engines; false lets them index it. Nothing is written when the page is already hidden (or already visible).' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'update_seo' ),
			),
			array(
				'name'        => 'seo-audit',
				'label'       => 'Check SEO titles and descriptions',
				'description' => 'Read-only check of published pages and posts: lists the ones with no meta description, or whose SEO title (recommended 30–60 characters) or description (recommended 120–158 characters) is too long or too short. Pages hidden from search engines are skipped. It checks per_page items per call, oldest first; call it again with next_page until next_page is null. Fix problems with pressley/seo-update.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'post_type' => self::string( 'Only this content type. Default: pages and posts.', array( 'page', 'post', 'product' ) ),
					'page'      => self::integer( 'Page of results.' ),
					'per_page'  => self::integer( 'Items checked per call (max 50, default 20).' ),
				),
				'callback'    => array( $this, 'audit' ),
			),
		);
	}

	/**
	 * Reads the SEO settings of one item.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function get_seo( array $input ) {
		$plugin = self::plugin();
		if ( is_wp_error( $plugin ) ) {
			return $plugin;
		}
		$post = self::target( (int) $input['id'], false );
		if ( is_wp_error( $post ) ) {
			return $post;
		}

		$stored    = self::stored( $post, $plugin );
		$templates = self::templates( $post, $plugin );
		$effective = self::effective( $post, $plugin );
		$title     = $effective ? $effective['title'] : self::render( '' !== $stored['title'] ? $stored['title'] : $templates['title'], $post, $plugin );
		$desc      = $effective ? $effective['description'] : self::render( '' !== $stored['description'] ? $stored['description'] : $templates['description'], $post, $plugin );

		$out = array(
			'id'          => (int) $post->ID,
			'type'        => $post->post_type,
			'post_title'  => Guard::title( $post ),
			'link'        => (string) get_permalink( $post ),
			'locked'      => \Pressley\Settings::is_locked( (int) $post->ID ),
			'plugin'      => $plugin,
			'plugin_name' => self::NAMES[ $plugin ],
			'seo'         => $stored,
			'templates'   => $templates,
			'effective'   => $effective,
			'lengths'     => array(
				'title'       => self::length( $title ),
				'description' => self::length( $desc ),
			),
			'recommended' => self::recommended(),
			'issues'      => self::issues( $title, $desc, '' !== $stored['description'] ),
		);
		if ( 'rankmath' === $plugin && ! self::rankmath_ready() ) {
			$out['note'] = 'Rank Math has not finished its first-run setup (registration step), so it does not add SEO tags to the pages yet. The values can still be read and changed; ask the site owner to complete or skip the setup in Rank Math.';
		} elseif ( ! $effective ) {
			$out['note'] = 'The plugin did not report the rendered values; lengths are worked out from the stored values and templates.';
		}
		if ( self::$debug ) {
			$out['debug'] = array_values( array_unique( self::$debug ) );
		}
		if ( '0' === (string) get_option( 'blog_public' ) ) {
			$out['site_note'] = 'The whole site asks search engines not to index it (Settings → Reading). Changing one page does not change that.';
		}
		return $out;
	}

	/**
	 * Updates the SEO settings of one item.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update_seo( array $input, Change $change ) {
		$plugin = self::plugin();
		if ( is_wp_error( $plugin ) ) {
			return $plugin;
		}
		$post = self::target( (int) $input['id'], true );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$keys    = self::KEYS[ $plugin ];
		$current = self::stored( $post, $plugin );

		// Work out every write first, so a refusal leaves everything untouched.
		$writes = array();
		$notes  = array();
		foreach ( array( 'title', 'description', 'focus_keyphrase' ) as $field ) {
			if ( ! array_key_exists( $field, $input ) ) {
				continue;
			}
			$clean = self::plain_text( (string) $input[ $field ], $field );
			if ( is_wp_error( $clean ) ) {
				return $clean;
			}
			if ( $clean === $current[ $field ] ) {
				continue;
			}
			$value = $clean;
			if ( 'focus_keyphrase' === $field && 'rankmath' === $plugin ) {
				if ( str_contains( $clean, ',' ) ) {
					return new WP_Error(
						'pressley_keyphrase_comma',
						'Rank Math stores all keyphrases of a page in one list separated by commas, so the focus keyphrase cannot contain a comma: it would be split into several keyphrases. Send one keyphrase without commas (for example "tapas andorra"). Nothing was changed.',
						array( 'status' => 400 )
					);
				}
				// Keep Rank Math's additional keyphrases; replace only the main one.
				$list  = self::keyphrase_list( array_merge( array( $clean ), $current['extra_keyphrases'] ) );
				$value = implode( ',', $list );
				if ( '' === $clean && $list ) {
					$notes[] = sprintf( 'Rank Math always treats the first keyphrase as the main one, so the secondary keyphrase "%s" is now the main focus keyphrase. Remaining secondary keyphrases: %s.', $list[0], count( $list ) > 1 ? implode( ', ', array_slice( $list, 1 ) ) : 'none' );
				} elseif ( '' !== $clean && in_array( self::fold( $clean ), array_map( static fn( $extra ): string => self::fold( (string) $extra ), $current['extra_keyphrases'] ), true ) ) {
					$notes[] = sprintf( '"%s" was already a secondary keyphrase; it is now the main one and is no longer listed twice.', $clean );
				}
			}
			$writes[ $field ] = '' === $value ? null : $value;
		}

		if ( array_key_exists( 'canonical', $input ) ) {
			$canonical = self::canonical( (string) $input['canonical'] );
			if ( is_wp_error( $canonical ) ) {
				return $canonical;
			}
			if ( $canonical !== $current['canonical'] ) {
				$writes['canonical'] = '' === $canonical ? null : $canonical;
			}
		}

		if ( array_key_exists( 'noindex', $input ) ) {
			// Only a change in what search engines are told counts: a page that
			// is already hidden (or already visible) is left as it is.
			$noindex = (bool) rest_sanitize_boolean( $input['noindex'] );
			if ( $noindex !== $current['noindex'] ) {
				$writes['noindex'] = self::noindex_value( $post, $plugin, $noindex );
			}
		}

		if ( ! $writes ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Nothing would change: the new values are the same as the current ones.', array( 'status' => 409 ) );
		}

		foreach ( array_keys( $writes ) as $field ) {
			$protected = $change->protect( 'meta', Snapshots::meta_id( (int) $post->ID, $keys[ $field ] ) );
			if ( is_wp_error( $protected ) ) {
				return $protected;
			}
		}

		foreach ( $writes as $field => $value ) {
			if ( null === $value || '' === $value || array() === $value ) {
				delete_post_meta( $post->ID, $keys[ $field ] );
			} else {
				update_post_meta( $post->ID, $keys[ $field ], wp_slash( $value ) );
			}
		}
		self::refresh( (int) $post->ID, $plugin );

		$after   = self::stored( $post, $plugin );
		$labels  = self::labels();
		$before  = array();
		$now     = array();
		$changed = array();
		foreach ( array_keys( $writes ) as $field ) {
			$old       = self::display( $field, $current[ $field ] );
			$new       = self::display( $field, $after[ $field ] );
			$before[]  = $labels[ $field ] . ': ' . $old;
			$now[]     = $labels[ $field ] . ': ' . $new;
			$changed[] = $labels[ $field ] . ': ' . $old . ' → ' . $new;
		}

		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => (int) $post->ID,
				'object_title' => Guard::title( $post ),
				'before'       => implode( "\n", $before ),
				'after'        => implode( "\n", $now ),
				'fields'       => array_values(
					array_map(
						static function ( string $field ) use ( $keys ): string {
							return 'meta:' . $keys[ $field ];
						},
						array_keys( $writes )
					)
				),
				'module'       => 'seo',
			)
		);

		$templates = self::templates( $post, $plugin );
		$title     = self::render( '' !== $after['title'] ? $after['title'] : $templates['title'], $post, $plugin );
		$desc      = self::render( '' !== $after['description'] ? $after['description'] : $templates['description'], $post, $plugin );
		$out       = array(
			'id'          => (int) $post->ID,
			'post_title'  => Guard::title( $post ),
			'plugin'      => $plugin,
			'plugin_name' => self::NAMES[ $plugin ],
			'changed'     => $changed,
			'seo'         => $after,
			'lengths'     => array(
				'title'       => self::length( $title ),
				'description' => self::length( $desc ),
			),
			'issues'      => self::issues( $title, $desc, '' !== $after['description'] ),
		);
		if ( $notes ) {
			$out['notes'] = $notes;
		}
		return $out;
	}

	/**
	 * Rank Math keyphrases without blanks and without repeats (compared
	 * case-insensitively; the first spelling is kept).
	 *
	 * @param string[] $keyphrases Keyphrases, main one first.
	 * @return string[]
	 */
	private static function keyphrase_list( array $keyphrases ): array {
		$out  = array();
		$seen = array();
		foreach ( $keyphrases as $keyphrase ) {
			$keyphrase = trim( (string) $keyphrase );
			$folded    = self::fold( $keyphrase );
			if ( '' === $keyphrase || isset( $seen[ $folded ] ) ) {
				continue;
			}
			$seen[ $folded ] = true;
			$out[]           = $keyphrase;
		}
		return $out;
	}

	/**
	 * A keyphrase in the form used to compare two of them.
	 *
	 * @param string $keyphrase Keyphrase.
	 */
	private static function fold( string $keyphrase ): string {
		return Differ::lower( trim( (string) preg_replace( '/\s+/u', ' ', $keyphrase ) ) );
	}

	/**
	 * Lists published items whose SEO title or description needs attention.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function audit( array $input ) {
		$plugin = self::plugin();
		if ( is_wp_error( $plugin ) ) {
			return $plugin;
		}
		$types = array( 'page', 'post' );
		if ( ! empty( $input['post_type'] ) ) {
			$type = sanitize_key( (string) $input['post_type'] );
			if ( ! post_type_exists( $type ) || ! is_post_type_viewable( $type ) ) {
				return new WP_Error( 'pressley_bad_post_type', sprintf( 'There is no public content type called "%s" on this site.', $type ), array( 'status' => 404 ) );
			}
			$types = array( $type );
		}
		$per_page = self::per_page( $input );
		$page     = max( 1, (int) ( $input['page'] ?? 1 ) );
		$query    = new WP_Query(
			array(
				'post_type'        => $types,
				'post_status'      => 'publish',
				'has_password'     => false,
				'posts_per_page'   => $per_page,
				'paged'            => $page,
				'orderby'          => 'ID',
				'order'            => 'ASC',
				'suppress_filters' => false,
			)
		);

		$items   = array();
		$skipped = 0;
		foreach ( $query->posts as $post ) {
			if ( ! $post instanceof WP_Post || ! current_user_can( 'read_post', $post->ID ) ) {
				continue;
			}
			$stored = self::stored( $post, $plugin );
			if ( $stored['noindex'] ) {
				++$skipped;
				continue;
			}
			$templates = self::templates( $post, $plugin );
			$title     = self::render( '' !== $stored['title'] ? $stored['title'] : $templates['title'], $post, $plugin );
			$desc      = self::render( '' !== $stored['description'] ? $stored['description'] : $templates['description'], $post, $plugin );
			$issues    = self::issues( $title, $desc, '' !== $stored['description'] );
			if ( ! $issues ) {
				continue;
			}
			$items[] = array(
				'id'                 => (int) $post->ID,
				'type'               => $post->post_type,
				'post_title'         => Guard::title( $post ),
				'link'               => (string) get_permalink( $post ),
				'locked'             => \Pressley\Settings::is_locked( (int) $post->ID ),
				'seo_title'          => $title,
				'seo_title_length'   => self::length( $title ),
				'title_is_custom'    => '' !== $stored['title'],
				'description'        => $desc,
				'description_length' => self::length( $desc ),
				'description_custom' => '' !== $stored['description'],
				'issues'             => $issues,
			);
		}

		$total_pages = (int) $query->max_num_pages;
		return array(
			'plugin'         => $plugin,
			'plugin_name'    => self::NAMES[ $plugin ],
			'recommended'    => self::recommended(),
			'page'           => $page,
			'per_page'       => $per_page,
			'checked'        => count( $query->posts ),
			'skipped_hidden' => $skipped,
			'total_items'    => (int) $query->found_posts,
			'total_pages'    => $total_pages,
			'next_page'      => $page < $total_pages ? $page + 1 : null,
			'items'          => $items,
		);
	}

	/**
	 * The active SEO plugin.
	 *
	 * @return string|WP_Error "yoast" or "rankmath".
	 */
	private static function plugin() {
		$plugin = Site_Detector::seo_plugin();
		if ( ! isset( self::KEYS[ $plugin ] ) ) {
			return new WP_Error( 'pressley_no_seo_plugin', 'No supported SEO plugin (Yoast SEO or Rank Math) is active on this site.', array( 'status' => 409 ) );
		}
		return $plugin;
	}

	/**
	 * Authorizes the item a tool works on.
	 *
	 * @param int  $id    Post ID.
	 * @param bool $write Whether the tool will change it.
	 * @return WP_Post|WP_Error
	 */
	private static function target( int $id, bool $write ) {
		$post = $id > 0 ? get_post( $id ) : null;
		if ( $write && $post instanceof WP_Post && in_array( $post->post_type, array( 'product', 'product_variation' ), true ) ) {
			// Products belong to the shop: the Store area must be on as well.
			$allowed = Guard::authorize( 'store', false );
			if ( is_wp_error( $allowed ) ) {
				return $allowed;
			}
		}
		$post = Guard::authorize_post( $id, $write ? 'edit_post' : 'read_post' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		if ( 'attachment' === $post->post_type || ! is_post_type_viewable( $post->post_type ) ) {
			return new WP_Error( 'pressley_bad_post_type', 'SEO settings exist only for pages, posts, products and other public content.', array( 'status' => 400 ) );
		}
		return $post;
	}

	/**
	 * The values stored for one item.
	 *
	 * @param WP_Post $post   Post.
	 * @param string  $plugin Active plugin.
	 * @return array<string,mixed>
	 */
	private static function stored( WP_Post $post, string $plugin ): array {
		$keys = self::KEYS[ $plugin ];
		$id   = (int) $post->ID;

		$keyphrases = array( self::meta_text( $id, $keys['focus_keyphrase'] ) );
		if ( 'rankmath' === $plugin ) {
			$keyphrases = array_values( array_filter( array_map( 'trim', explode( ',', $keyphrases[0] ) ), 'strlen' ) );
		}
		$setting = self::raw_noindex( $post, $plugin );
		if ( 'rankmath' === $plugin ) {
			$setting = in_array( 'noindex', (array) $setting, true ) ? 'noindex' : ( in_array( 'index', (array) $setting, true ) ? 'index' : 'default' );
		} else {
			$setting = '1' === $setting ? 'noindex' : ( '2' === $setting ? 'index' : 'default' );
		}

		$out = array(
			'title'           => self::meta_text( $id, $keys['title'] ),
			'description'     => self::meta_text( $id, $keys['description'] ),
			'focus_keyphrase' => (string) ( $keyphrases[0] ?? '' ),
		);
		if ( 'rankmath' === $plugin ) {
			$out['extra_keyphrases'] = array_slice( $keyphrases, 1 );
		}
		$out['canonical']        = self::meta_text( $id, $keys['canonical'] );
		$out['noindex']          = 'noindex' === $setting || ( 'default' === $setting && self::type_noindex( $post->post_type, $plugin ) );
		$out['indexing_setting'] = $setting;
		$out['social']           = array(
			'facebook_title'       => self::meta_text( $id, $keys['social_title'] ),
			'facebook_description' => self::meta_text( $id, $keys['social_description'] ),
			'x_title'              => self::meta_text( $id, $keys['twitter_title'] ),
			'x_description'        => self::meta_text( $id, $keys['twitter_description'] ),
		);
		return $out;
	}

	/**
	 * The raw noindex setting: Yoast's "0"/"1"/"2" string or Rank Math's robots list.
	 *
	 * @param WP_Post $post   Post.
	 * @param string  $plugin Active plugin.
	 * @return string|string[]
	 */
	private static function raw_noindex( WP_Post $post, string $plugin ) {
		$value = get_post_meta( $post->ID, self::KEYS[ $plugin ]['noindex'], true );
		if ( 'rankmath' === $plugin ) {
			return array_values( array_filter( array_map( 'strval', is_array( $value ) ? $value : array() ), 'strlen' ) );
		}
		return is_scalar( $value ) ? (string) $value : '';
	}

	/**
	 * The value to store for a noindex choice.
	 *
	 * @param WP_Post $post    Post.
	 * @param string  $plugin  Active plugin.
	 * @param bool    $noindex Whether to hide the page from search engines.
	 * @return string|string[]
	 */
	private static function noindex_value( WP_Post $post, string $plugin, bool $noindex ) {
		if ( 'rankmath' === $plugin ) {
			// Same shape Rank Math's own toggle produces: other directives kept, index/noindex swapped.
			$robots   = array_values( array_diff( (array) self::raw_noindex( $post, $plugin ), array( 'index', 'noindex' ) ) );
			$robots[] = $noindex ? 'noindex' : 'index';
			return $robots;
		}
		if ( $noindex ) {
			return '1';
		}
		// Back to the post type default when that already allows indexing.
		return self::type_noindex( $post->post_type, $plugin ) ? '2' : '';
	}

	/**
	 * Whether the plugin hides this post type from search engines by default.
	 *
	 * @param string $post_type Post type.
	 * @param string $plugin    Active plugin.
	 */
	private static function type_noindex( string $post_type, string $plugin ): bool {
		try {
			if ( 'yoast' === $plugin && class_exists( '\WPSEO_Options' ) ) {
				return (bool) \WPSEO_Options::get( 'noindex-' . $post_type, false );
			}
			if ( 'rankmath' === $plugin && class_exists( '\RankMath\Helper' ) ) {
				$robots = \RankMath\Helper::get_settings( "titles.pt_{$post_type}_custom_robots" )
					? \RankMath\Helper::get_settings( "titles.pt_{$post_type}_robots", array() )
					: \RankMath\Helper::get_settings( 'titles.robots_global', array() );
				return in_array( 'noindex', (array) $robots, true );
			}
		} catch ( \Throwable $error ) {
			return false;
		}
		return false;
	}

	/**
	 * The plugin's default title and description templates for this post type.
	 *
	 * @param WP_Post $post   Post.
	 * @param string  $plugin Active plugin.
	 * @return array{title:string,description:string}
	 */
	private static function templates( WP_Post $post, string $plugin ): array {
		$type = $post->post_type;
		$out  = array(
			'title'       => '',
			'description' => '',
		);
		try {
			if ( 'yoast' === $plugin && class_exists( '\WPSEO_Options' ) ) {
				$out['title']       = (string) \WPSEO_Options::get( 'title-' . $type, '' );
				$out['description'] = (string) \WPSEO_Options::get( 'metadesc-' . $type, '' );
			} elseif ( 'rankmath' === $plugin ) {
				$out['title'] = '%title% %sep% %sitename%';
				if ( class_exists( '\RankMath\Helper' ) ) {
					$out['title']       = (string) \RankMath\Helper::get_settings( "titles.pt_{$type}_title", $out['title'] );
					$out['description'] = (string) \RankMath\Helper::get_settings( "titles.pt_{$type}_description", '' );
				}
			}
		} catch ( \Throwable $error ) {
			return $out;
		}
		return $out;
	}

	/**
	 * Fills in the plugin's template variables for one item.
	 *
	 * @param string  $text   Title or description, possibly with variables.
	 * @param WP_Post $post   Post.
	 * @param string  $plugin Active plugin.
	 */
	private static function render( string $text, WP_Post $post, string $plugin ): string {
		if ( '' === $text || ! str_contains( $text, '%' ) ) {
			return self::text( $text );
		}
		try {
			if ( 'yoast' === $plugin && function_exists( 'wpseo_replace_vars' ) ) {
				return self::text( (string) wpseo_replace_vars( $text, $post ) );
			}
			if ( 'rankmath' === $plugin && self::rankmath_ready() ) {
				rank_math()->variables->setup();
				return self::text( (string) \RankMath\Helper::replace_vars( $text, $post ) );
			}
		} catch ( \Throwable $error ) {
			self::failed( $error );
			return self::text( $text );
		}
		return self::text( $text );
	}

	/**
	 * The title, description, canonical and robots the plugin outputs for one
	 * item, when the plugin can say so outside a page view.
	 *
	 * @param WP_Post $post   Post.
	 * @param string  $plugin Active plugin.
	 * @return array{title:string,description:string,canonical:string,robots:string}|null
	 */
	private static function effective( WP_Post $post, string $plugin ): ?array {
		try {
			if ( 'yoast' === $plugin && function_exists( 'YoastSEO' ) ) {
				$meta = YoastSEO()->meta->for_post( (int) $post->ID );
				if ( ! $meta ) {
					return null;
				}
				$robots = $meta->robots;
				return array(
					'title'       => self::text( (string) $meta->title ),
					'description' => self::text( (string) $meta->description ),
					'canonical'   => (string) $meta->canonical,
					'robots'      => is_array( $robots ) ? implode( ', ', array_values( array_filter( array_map( 'strval', $robots ), 'strlen' ) ) ) : (string) $robots,
				);
			}
			if ( 'rankmath' === $plugin && self::rankmath_ready() && class_exists( '\RankMath\Paper\Singular' ) && method_exists( '\RankMath\Paper\Singular', 'get_seo_meta' ) ) {
				$meta = ( new \RankMath\Paper\Singular() )->get_seo_meta( (int) $post->ID );
				if ( ! is_array( $meta ) || ! empty( $meta['error'] ) ) {
					return null;
				}
				return array(
					'title'       => self::text( (string) ( $meta['title'] ?? '' ) ),
					'description' => self::text( (string) ( $meta['description'] ?? '' ) ),
					'canonical'   => (string) ( $meta['canonical'] ?? '' ),
					'robots'      => implode( ', ', array_values( array_filter( array_map( 'strval', (array) ( $meta['robots'] ?? array() ) ), 'strlen' ) ) ),
				);
			}
		} catch ( \Throwable $error ) {
			self::failed( $error );
			return null;
		}
		return null;
	}

	/**
	 * Whether Rank Math is fully running. Until its first-run registration is
	 * completed or skipped it loads only its admin screens: no template
	 * variables and no tags on the pages.
	 */
	private static function rankmath_ready(): bool {
		return function_exists( 'rank_math' ) && class_exists( '\RankMath\Helper' ) && isset( rank_math()->variables ) && is_object( rank_math()->variables ) && is_callable( array( rank_math()->variables, 'setup' ) );
	}

	/**
	 * Notes an error raised by the SEO plugin. Pressley carries on without the
	 * plugin's help; development sites get the reason in the tool result.
	 *
	 * @param \Throwable $error Error.
	 */
	private static function failed( \Throwable $error ): void {
		$message = sprintf( '%s in %s:%d', $error->getMessage(), basename( $error->getFile() ), $error->getLine() );
		if ( defined( 'WP_DEBUG_LOG' ) && WP_DEBUG_LOG ) {
			error_log( 'Pressley: SEO plugin call failed: ' . $message ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- opt-in debug log.
		}
		if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
			self::$debug[] = $message;
		}
	}

	/**
	 * Lets the plugin pick up meta written outside its editor.
	 *
	 * Yoast reads titles and robots from its indexables table. It does rebuild
	 * a post's indexable at the end of any request that changed `_yoast_wpseo_*`
	 * meta (Indexable_Post_Meta_Watcher), which also covers Undo; rebuilding it
	 * here as well makes the new values visible immediately. Rank Math reads
	 * post meta directly and only caches its sitemaps.
	 *
	 * @param int    $post_id Post ID.
	 * @param string $plugin  Active plugin.
	 */
	private static function refresh( int $post_id, string $plugin ): void {
		clean_post_cache( $post_id );
		try {
			if ( 'yoast' === $plugin && function_exists( 'YoastSEO' ) ) {
				$watcher = YoastSEO()->classes->get( 'Yoast\WP\SEO\Integrations\Watchers\Indexable_Post_Watcher' );
				if ( $watcher && is_callable( array( $watcher, 'build_indexable' ) ) ) {
					$watcher->build_indexable( $post_id );
				}
			} elseif ( 'rankmath' === $plugin ) {
				// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- Rank Math's public hook API.
				do_action( 'rank_math/sitemap/invalidate_object_type', 'post', $post_id ); // phpcs:ignore WordPress.NamingConventions.ValidHookName.UseUnderscores -- Rank Math's own hook.
			}
		} catch ( \Throwable $error ) {
			if ( defined( 'WP_DEBUG_LOG' ) && WP_DEBUG_LOG ) {
				error_log( 'Pressley: SEO cache refresh failed: ' . $error->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- opt-in debug log.
			}
		}
	}

	/**
	 * Cleans a title, description or keyphrase written by the assistant.
	 * The plugins' variables (%%title%%, %title%, %customfield(x)%) survive;
	 * HTML is refused rather than silently stripped.
	 *
	 * @param string $value Value from the model.
	 * @param string $field Field name, for the message.
	 * @return string|WP_Error
	 */
	private static function plain_text( string $value, string $field ) {
		$value = trim( $value );
		if ( '' === $value ) {
			return '';
		}
		if ( preg_match( '/<\s*\/?\s*[a-z!?]/i', $value ) || wp_strip_all_tags( $value ) !== $value ) {
			return new WP_Error(
				'pressley_plain_text_only',
				sprintf( 'The %s must be plain text: HTML tags are not allowed there. Nothing was changed.', str_replace( '_', ' ', $field ) ),
				array( 'status' => 400 )
			);
		}
		// sanitize_text_field() would read "%da" in %date% as an encoded byte and drop it, so variables are set aside first.
		$tokens = array();
		$masked = (string) preg_replace_callback(
			'/%%?[a-z0-9_-]+(?:\([^()%]*\))?%%?/i',
			static function ( array $match ) use ( &$tokens ): string {
				$tokens[] = $match[0];
				return 'pressleyvar' . ( count( $tokens ) - 1 ) . 'x';
			},
			$value
		);
		$clean  = sanitize_text_field( $masked );
		foreach ( $tokens as $index => $token ) {
			$clean = str_replace( 'pressleyvar' . $index . 'x', $token, $clean );
		}
		return $clean;
	}

	/**
	 * Validates a canonical URL.
	 *
	 * @param string $url URL from the model ("" to remove it).
	 * @return string|WP_Error
	 */
	private static function canonical( string $url ) {
		$url = trim( $url );
		if ( '' === $url ) {
			return '';
		}
		$valid = Html_Guard::validate_url( $url );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		$scheme = strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) );
		$host   = (string) wp_parse_url( $url, PHP_URL_HOST );
		$clean  = esc_url_raw( $url, array( 'http', 'https' ) );
		if ( ! in_array( $scheme, array( 'http', 'https' ), true ) || '' === $host || '' === $clean ) {
			return new WP_Error( 'pressley_bad_url', 'The canonical URL must be a full web address starting with https:// (or http://). Nothing was changed.', array( 'status' => 400 ) );
		}
		return $clean;
	}

	/**
	 * Length problems of a title and description, in plain words.
	 *
	 * A page with no description of its own counts as missing one, even when
	 * the plugin fills in an automatic one (Rank Math uses an excerpt of the
	 * page by default): that text was not written for search results.
	 *
	 * @param string $title       Title as search engines get it.
	 * @param string $description Description as search engines get it.
	 * @param bool   $custom      Whether the description was written for this page.
	 * @return array<int,array{code:string,message:string}>
	 */
	private static function issues( string $title, string $description, bool $custom ): array {
		$issues = array();
		$t      = self::length( $title );
		$d      = $custom ? self::length( $description ) : 0;
		if ( $t > self::TITLE_MAX ) {
			$issues[] = array(
				'code'    => 'title_too_long',
				'message' => sprintf( 'The SEO title has %1$d characters; search results cut it after about %2$d.', $t, self::TITLE_MAX ),
			);
		} elseif ( $t < self::TITLE_MIN ) {
			$issues[] = array(
				'code'    => 'title_too_short',
				'message' => sprintf( 'The SEO title has only %1$d characters; %2$d–%3$d describe the page better.', $t, self::TITLE_MIN, self::TITLE_MAX ),
			);
		}
		if ( 0 === $d ) {
			$issues[] = array(
				'code'    => 'missing_description',
				'message' => '' === $description
					? 'There is no meta description, so search engines pick a piece of the page text instead.'
					: 'No meta description was written for this page; the SEO plugin fills in an automatic one from the page text.',
			);
		} elseif ( $d > self::DESCRIPTION_MAX ) {
			$issues[] = array(
				'code'    => 'description_too_long',
				'message' => sprintf( 'The meta description has %1$d characters; search results cut it after about %2$d.', $d, self::DESCRIPTION_MAX ),
			);
		} elseif ( $d < self::DESCRIPTION_MIN ) {
			$issues[] = array(
				'code'    => 'description_too_short',
				'message' => sprintf( 'The meta description has only %1$d characters; aim for %2$d–%3$d.', $d, self::DESCRIPTION_MIN, self::DESCRIPTION_MAX ),
			);
		}
		return $issues;
	}

	/**
	 * Recommended lengths.
	 *
	 * @return array<string,int>
	 */
	private static function recommended(): array {
		return array(
			'title_min'       => self::TITLE_MIN,
			'title_max'       => self::TITLE_MAX,
			'description_min' => self::DESCRIPTION_MIN,
			'description_max' => self::DESCRIPTION_MAX,
		);
	}

	/**
	 * Field names for the change log, in the site's language.
	 *
	 * @return array<string,string>
	 */
	private static function labels(): array {
		return array(
			'title'           => __( 'SEO title', 'benexe-pressley' ),
			'description'     => __( 'Meta description', 'benexe-pressley' ),
			'focus_keyphrase' => __( 'Focus keyphrase', 'benexe-pressley' ),
			'canonical'       => __( 'Canonical URL', 'benexe-pressley' ),
			'noindex'         => __( 'Hidden from search engines', 'benexe-pressley' ),
		);
	}

	/**
	 * A stored value as the change log shows it.
	 *
	 * @param string $field Field name.
	 * @param mixed  $value Value from stored().
	 */
	private static function display( string $field, $value ): string {
		if ( 'noindex' === $field ) {
			return $value ? __( 'Yes', 'benexe-pressley' ) : __( 'No', 'benexe-pressley' );
		}
		$value = (string) $value;
		return '' === $value ? __( '(empty)', 'benexe-pressley' ) : Differ::clip( $value, 300 );
	}

	/**
	 * A meta value as a trimmed string ('' for anything else).
	 *
	 * @param int    $post_id Post ID.
	 * @param string $key     Meta key.
	 */
	private static function meta_text( int $post_id, string $key ): string {
		$value = get_post_meta( $post_id, $key, true );
		return is_scalar( $value ) ? trim( (string) $value ) : '';
	}

	/**
	 * Text as a person reads it: no tags, entities decoded, spaces collapsed.
	 *
	 * @param string $text Text.
	 */
	private static function text( string $text ): string {
		$text = html_entity_decode( wp_strip_all_tags( $text ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
		return trim( (string) preg_replace( '/\s+/u', ' ', $text ) );
	}

	/**
	 * Length in characters.
	 *
	 * @param string $text Text.
	 */
	private static function length( string $text ): int {
		return Differ::length( $text );
	}
}
