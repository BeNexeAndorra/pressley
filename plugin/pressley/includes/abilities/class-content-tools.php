<?php
/**
 * Pages, posts and other content.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Differ;
use Pressley\Guard;
use Pressley\Html_Guard;
use Pressley\Settings;
use Pressley\Site_Detector;
use WP_Error;
use WP_Post;
use WP_Query;

defined( 'ABSPATH' ) || exit;

/**
 * content-list, content-get, content-find, content-create, content-update,
 * content-trash and terms-list.
 */
final class Content_Tools extends Tools {

	private const STATUSES = array( 'publish', 'draft', 'pending', 'private', 'future' );

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'content-list',
				'label'       => 'List pages and posts',
				'description' => 'Lists pages, posts or another content type, newest change first. Each item says which builder it uses (elementor, blocks, classic) and whether the owner locked it.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'post_type' => self::string( 'Content type slug: page (default), post, or any public type such as product or wp_navigation.' ),
					'search'    => self::string( 'Only items whose title or text contains this.' ),
					'status'    => self::string( 'Only this status.', array_merge( self::STATUSES, array( 'trash' ) ) ),
					'parent'    => self::integer( 'Only children of this page ID.', 0 ),
					'page'      => self::integer( 'Page of results.' ),
					'per_page'  => self::integer( 'Items per page (max 50).' ),
				),
				'callback'    => array( $this, 'list_items' ),
			),
			array(
				'name'        => 'content-get',
				'label'       => 'Read a page or post',
				'description' => 'Returns one page or post with its raw content. For Elementor pages the real content lives in Elementor: use pressley/elementor-get instead. For block pages, pressley/blocks-get gives a structured view.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'id'        => self::integer( 'Page or post ID.' ),
					'max_chars' => self::integer( 'Cut the content after this many characters (default 30000).' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'get_item' ),
			),
			array(
				'name'        => 'content-find',
				'label'       => 'Find text across the site',
				'description' => 'Searches titles, content and Elementor widgets for a piece of text and says where it is (page, and Elementor element when relevant). Use it to locate what a request refers to, e.g. "lunch menu".',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'query'     => self::string( 'Text to look for (at least 2 characters).' ),
					'post_type' => self::string( 'Restrict to one content type. Default: pages and posts.' ),
				),
				'required'    => array( 'query' ),
				'callback'    => array( $this, 'find' ),
			),
			array(
				'name'        => 'content-create',
				'label'       => 'Create a page or post',
				'description' => 'Creates a page or post. It is saved as a draft unless status says otherwise. Content is block markup or simple HTML.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'post_type' => self::string( 'page (default) or post, or another public content type.' ),
					'title'     => self::string( 'Title.' ),
					'content'   => self::string( 'Content as block markup or simple HTML. Style with the theme: preset block attributes such as textColor, backgroundColor or fontSize, or var:preset values; standard block sizes (column widths, spacer heights, image proportions) and the markup of registered patterns are fine, custom CSS is refused.' ),
					'excerpt'   => self::string( 'Short summary.' ),
					'status'    => self::string( 'draft (default), pending, private or publish.', array( 'draft', 'pending', 'private', 'publish' ) ),
					'slug'      => self::string( 'URL slug.' ),
					'parent'    => self::integer( 'Parent page ID.', 0 ),
				),
				'required'    => array( 'title' ),
				'callback'    => array( $this, 'create' ),
			),
			array(
				'name'        => 'content-update',
				'label'       => 'Update a page or post',
				'description' => 'Changes a page or post. For small text edits pass "replacements" (exact search → replace); pass "content" only to rewrite the whole thing. Do not use for the layout of Elementor pages: use the elementor tools.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'             => self::integer( 'Page or post ID.' ),
					'title'          => self::string( 'New title.' ),
					'replacements'   => self::replacements(),
					'content'        => self::string( 'Full new content (block markup or simple HTML). Replaces everything. Style with the theme: preset block attributes such as textColor, backgroundColor or fontSize, or var:preset values; standard block sizes (column widths, spacer heights, image proportions) and the markup of registered patterns are fine, custom CSS is refused.' ),
					'excerpt'        => self::string( 'New short summary.' ),
					'status'         => self::string( 'New status.', array( 'draft', 'pending', 'private', 'publish' ) ),
					'slug'           => self::string( 'New URL slug.' ),
					'featured_media' => self::integer( 'Media ID of the new featured image, or 0 to remove it.', 0 ),
					'terms'          => array(
						'type'                 => 'object',
						'description'          => 'Terms to set, per taxonomy, as lists of term IDs. Example: {"category":[3,7]}.',
						'additionalProperties' => array(
							'type'  => 'array',
							'items' => array( 'type' => 'integer' ),
						),
					),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'update' ),
			),
			array(
				'name'        => 'content-trash',
				'label'       => 'Move a page or post to the bin',
				'description' => 'Moves a page or post to the bin. Nothing is deleted permanently, and it can be undone.',
				'area'        => 'content',
				'write'       => true,
				'destructive' => true,
				'input'       => array(
					'id' => self::integer( 'Page or post ID.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'trash' ),
			),
			array(
				'name'        => 'terms-list',
				'label'       => 'List categories or tags',
				'description' => 'Lists the terms of a taxonomy (category, post_tag, product_cat…), with their IDs for use in content-update.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'taxonomy' => self::string( 'Taxonomy slug. Default: category.' ),
					'search'   => self::string( 'Only terms whose name contains this.' ),
				),
				'callback'    => array( $this, 'terms' ),
			),
		);
	}

	/**
	 * Lists content.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function list_items( array $input ) {
		$type = $this->post_type( (string) ( $input['post_type'] ?? 'page' ) );
		if ( is_wp_error( $type ) ) {
			return $type;
		}
		$args = array(
			'post_type'      => $type,
			'post_status'    => isset( $input['status'] ) ? sanitize_key( (string) $input['status'] ) : self::STATUSES,
			'posts_per_page' => self::per_page( $input ),
			'paged'          => max( 1, (int) ( $input['page'] ?? 1 ) ),
			'orderby'        => 'modified',
			'order'          => 'DESC',
		);
		if ( ! empty( $input['search'] ) ) {
			$args['s'] = sanitize_text_field( (string) $input['search'] );
		}
		if ( isset( $input['parent'] ) ) {
			$args['post_parent'] = (int) $input['parent'];
		}
		$query = new WP_Query( $args );
		$items = array();
		foreach ( $query->posts as $post ) {
			if ( current_user_can( 'read_post', $post->ID ) ) {
				$items[] = self::summarize( $post );
			}
		}
		return array(
			'items'       => $items,
			'total'       => (int) $query->found_posts,
			'total_pages' => (int) $query->max_num_pages,
		);
	}

	/**
	 * Reads one item.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function get_item( array $input ) {
		$post = Guard::authorize_post( (int) $input['id'], 'read_post' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$max     = max( 500, min( 200000, (int) ( $input['max_chars'] ?? 30000 ) ) );
		$content = (string) $post->post_content;
		$length  = strlen( $content );
		$builder = Site_Detector::post_builder( $post );
		$item    = self::summarize( $post );

		$item['excerpt']        = $post->post_excerpt;
		$item['content']        = $length > $max ? substr( $content, 0, $max ) : $content;
		$item['content_length'] = $length;
		$item['truncated']      = $length > $max;
		$item['parent']         = (int) $post->post_parent;
		$item['template']       = (string) get_post_meta( $post->ID, '_wp_page_template', true );
		$item['featured_media'] = (int) get_post_thumbnail_id( $post );
		if ( 'elementor' === $builder ) {
			$item['note'] = 'This page is built with Elementor. The content above is only a plain-text copy; read and edit it with pressley/elementor-get and the other elementor tools.';
		}
		return $item;
	}

	/**
	 * Finds text across content.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function find( array $input ) {
		$query = trim( (string) $input['query'] );
		if ( strlen( $query ) < 2 ) {
			return new WP_Error( 'pressley_query_too_short', 'Search for at least 2 characters.', array( 'status' => 400 ) );
		}
		if ( isset( $input['post_type'] ) ) {
			$type = $this->post_type( (string) $input['post_type'] );
			if ( is_wp_error( $type ) ) {
				return $type;
			}
			$types = array( $type );
		} else {
			$types = array( 'page', 'post' );
		}

		$ids   = array();
		$found = new WP_Query(
			array(
				'post_type'      => $types,
				'post_status'    => self::STATUSES,
				's'              => $query,
				'posts_per_page' => 20,
				'fields'         => 'ids',
				'no_found_rows'  => true,
			)
		);
		$ids   = array_map( 'intval', $found->posts );

		if ( Site_Detector::has_elementor() ) {
			// Elementor stores its data JSON-encoded, so non-ASCII text is escaped there.
			$encoded = trim( (string) wp_json_encode( $query ), '"' );
			$meta    = new WP_Query(
				array(
					'post_type'      => $types,
					'post_status'    => self::STATUSES,
					'posts_per_page' => 20,
					'fields'         => 'ids',
					'no_found_rows'  => true,
					'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- bounded search on demand.
						'relation' => 'OR',
						array(
							'key'     => '_elementor_data',
							'value'   => $query,
							'compare' => 'LIKE',
						),
						array(
							'key'     => '_elementor_data',
							'value'   => $encoded,
							'compare' => 'LIKE',
						),
					),
				)
			);
			$ids     = array_values( array_unique( array_merge( $ids, array_map( 'intval', $meta->posts ) ) ) );
		}

		$results = array();
		foreach ( array_slice( $ids, 0, 20 ) as $id ) {
			$post = get_post( $id );
			if ( ! $post || ! current_user_can( 'read_post', $id ) ) {
				continue;
			}
			$matches = array();
			if ( Differ::contains_ci( $post->post_title, $query ) ) {
				$matches[] = array(
					'where'   => 'title',
					'snippet' => $post->post_title,
				);
			}
			if ( 'elementor' === Site_Detector::post_builder( $post ) ) {
				$matches = array_merge( $matches, Elementor_Tools::find_in_post( $id, $query ) );
			} else {
				$snippet = self::snippet( Differ::plain( $post->post_content ), $query );
				if ( '' !== $snippet ) {
					$matches[] = array(
						'where'   => 'content',
						'snippet' => $snippet,
					);
				}
			}
			if ( $matches ) {
				$results[] = array_merge( self::summarize( $post ), array( 'matches' => array_slice( $matches, 0, 8 ) ) );
			}
		}
		return array(
			'query'   => $query,
			'results' => $results,
		);
	}

	/**
	 * Creates content.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function create( array $input, Change $change ) {
		$type = $this->post_type( (string) ( $input['post_type'] ?? 'page' ) );
		if ( is_wp_error( $type ) ) {
			return $type;
		}
		if ( in_array( $type, \Pressley\Assistant_User::DESIGN_POST_TYPES, true ) ) {
			$allowed = Guard::authorize( 'design', true, true );
			if ( is_wp_error( $allowed ) ) {
				return $allowed;
			}
		}
		$object = get_post_type_object( $type );
		if ( ! $object || ! current_user_can( $object->cap->create_posts ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to create this kind of content.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		$status = (string) ( $input['status'] ?? 'draft' );
		if ( 'publish' === $status && ! current_user_can( $object->cap->publish_posts ) ) {
			$status = 'pending';
		}
		$content = (string) ( $input['content'] ?? '' );
		$excerpt = (string) ( $input['excerpt'] ?? '' );
		$valid   = Html_Guard::validate_change( '', $excerpt );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		$valid = Html_Guard::validate_change( '', $content );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}

		$post_id = wp_insert_post(
			wp_slash(
				array(
					'post_type'    => $type,
					'post_title'   => sanitize_text_field( (string) $input['title'] ),
					'post_content' => $content,
					'post_excerpt' => wp_kses_post( $excerpt ),
					'post_status'  => $status,
					'post_name'    => isset( $input['slug'] ) ? sanitize_title( (string) $input['slug'] ) : '',
					'post_parent'  => (int) ( $input['parent'] ?? 0 ),
				)
			),
			true
		);
		if ( is_wp_error( $post_id ) ) {
			return $post_id;
		}
		$change->created( 'post', $post_id );
		$post = get_post( $post_id );
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post_id,
				'object_title' => Guard::title( $post ),
				'before'       => '',
				'after'        => Differ::clip( Differ::plain( $content ), 200 ),
			)
		);
		return self::summarize( $post );
	}

	/**
	 * Updates content.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$data   = array();
		$fields = array();
		$ops    = array();
		$before = '';
		$after  = '';

		$touches_content = isset( $input['content'] ) || isset( $input['replacements'] );
		if ( $touches_content ) {
			if ( 'elementor' === Site_Detector::post_builder( $post ) ) {
				return new WP_Error( 'pressley_use_elementor', 'This page is built with Elementor, so its text lives in Elementor widgets. Use pressley/elementor-replace-text or pressley/elementor-update-element.', array( 'status' => 409 ) );
			}
			$old = (string) $post->post_content;
			if ( isset( $input['replacements'] ) ) {
				$applied = self::apply_replacements( $old, (array) $input['replacements'] );
				if ( is_wp_error( $applied ) ) {
					return $applied;
				}
				$new = $applied['text'];
				$ops = $applied['ops'];
			} else {
				$new = (string) $input['content'];
			}
			$valid = Html_Guard::validate_change( $old, $new );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
			if ( $new !== $old ) {
				$data['post_content']   = $new;
				$fields[]               = 'post_content';
				list( $before, $after ) = Differ::excerpt_pair( $old, $new );
			}
		}

		if ( isset( $input['title'] ) ) {
			$title = sanitize_text_field( (string) $input['title'] );
			if ( $title !== $post->post_title ) {
				$data['post_title'] = $title;
				$fields[]           = 'post_title';
				if ( '' === $before && '' === $after ) {
					$before = $post->post_title;
					$after  = $title;
				}
			}
		}
		if ( isset( $input['excerpt'] ) ) {
			$valid = Html_Guard::validate_change( (string) $post->post_excerpt, (string) $input['excerpt'] );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
			$data['post_excerpt'] = wp_kses_post( (string) $input['excerpt'] );
			$fields[]             = 'post_excerpt';
		}
		if ( isset( $input['slug'] ) ) {
			$data['post_name'] = sanitize_title( (string) $input['slug'] );
			$fields[]          = 'post_name';
		}
		if ( isset( $input['status'] ) && $input['status'] !== $post->post_status ) {
			$status = (string) $input['status'];
			if ( 'publish' === $status && ! current_user_can( 'publish_post', $post->ID ) ) {
				return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to publish this item.', 'benexe-pressley' ), array( 'status' => 403 ) );
			}
			$data['post_status'] = $status;
			$fields[]            = 'post_status';
			if ( '' === $before && '' === $after ) {
				$before = Guard::status_label( $post->post_status );
				$after  = Guard::status_label( $status );
			}
		}

		$has_media = array_key_exists( 'featured_media', $input );
		$terms     = isset( $input['terms'] ) && is_array( $input['terms'] ) ? $input['terms'] : array();
		if ( ! $data && ! $has_media && ! $terms ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Nothing would change: the new values are the same as the current ones.', array( 'status' => 409 ) );
		}
		if ( $has_media && (int) $input['featured_media'] > 0 && ! wp_attachment_is_image( (int) $input['featured_media'] ) ) {
			return new WP_Error( 'pressley_not_an_image', 'featured_media must be the ID of an image in the media library.', array( 'status' => 400 ) );
		}
		foreach ( array_keys( $terms ) as $taxonomy ) {
			if ( ! is_object_in_taxonomy( $post->post_type, (string) $taxonomy ) ) {
				return new WP_Error( 'pressley_bad_taxonomy', sprintf( 'This content type has no taxonomy called "%s".', $taxonomy ), array( 'status' => 400 ) );
			}
		}

		$protected = $change->protect( 'post', $post->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}

		if ( $data ) {
			$data['ID'] = $post->ID;
			$result     = Html_Guard::without_kses(
				static function () use ( $data ) {
					return wp_update_post( wp_slash( $data ), true );
				}
			);
			if ( is_wp_error( $result ) ) {
				return $result;
			}
		}
		if ( $has_media ) {
			$fields[] = 'meta:_thumbnail_id';
			if ( (int) $input['featured_media'] > 0 ) {
				set_post_thumbnail( $post->ID, (int) $input['featured_media'] );
			} else {
				delete_post_thumbnail( $post->ID );
			}
		}
		foreach ( $terms as $taxonomy => $ids ) {
			$fields[] = 'terms:' . $taxonomy;
			wp_set_object_terms( $post->ID, array_map( 'intval', (array) $ids ), (string) $taxonomy );
		}

		$description = array(
			'object_type'  => 'post',
			'object_id'    => $post->ID,
			'object_title' => Guard::title( $post ),
			'before'       => $before,
			'after'        => $after,
			'fields'       => array_values( array_unique( $fields ) ),
		);
		if ( $ops && array( 'post_content' ) === $description['fields'] ) {
			$description['ops'] = $ops;
		}
		$change->describe( $description );
		return self::summarize( get_post( $post->ID ) );
	}

	/**
	 * Moves content to the bin.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function trash( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'], 'delete_post' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		if ( 'trash' === $post->post_status ) {
			return new WP_Error( 'pressley_nothing_to_do', 'This item is already in the bin.', array( 'status' => 409 ) );
		}
		if ( (int) get_option( 'page_on_front' ) === $post->ID || (int) get_option( 'page_for_posts' ) === $post->ID ) {
			return new WP_Error( 'pressley_forbidden', __( 'This is the home page or the blog page of the site, so it cannot be moved to the bin.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		$protected = $change->protect( 'post', $post->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		if ( ! wp_trash_post( $post->ID ) ) {
			return new WP_Error( 'pressley_trash_failed', 'WordPress could not move this item to the bin.', array( 'status' => 500 ) );
		}
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => Guard::title( $post ),
				'before'       => Guard::status_label( $post->post_status ),
				'after'        => Guard::status_label( 'trash' ),
				'fields'       => array( 'post_status', 'post_name' ),
			)
		);
		return array(
			'id'     => $post->ID,
			'status' => 'trash',
		);
	}

	/**
	 * Lists terms.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function terms( array $input ) {
		$taxonomy = sanitize_key( (string) ( $input['taxonomy'] ?? 'category' ) );
		$object   = get_taxonomy( $taxonomy );
		if ( ! $object || ! $object->public ) {
			return new WP_Error( 'pressley_bad_taxonomy', sprintf( 'There is no public taxonomy called "%s".', $taxonomy ), array( 'status' => 404 ) );
		}
		$terms = get_terms(
			array(
				'taxonomy'   => $taxonomy,
				'hide_empty' => false,
				'number'     => 200,
				'search'     => sanitize_text_field( (string) ( $input['search'] ?? '' ) ),
			)
		);
		$items = array();
		foreach ( is_wp_error( $terms ) ? array() : $terms as $term ) {
			$items[] = array(
				'id'     => (int) $term->term_id,
				'name'   => $term->name,
				'slug'   => $term->slug,
				'parent' => (int) $term->parent,
				'count'  => (int) $term->count,
			);
		}
		return array(
			'taxonomy' => $taxonomy,
			'items'    => $items,
		);
	}

	/**
	 * Short description of a post, shared by every tool.
	 *
	 * @param WP_Post $post Post.
	 * @return array<string,mixed>
	 */
	public static function summarize( WP_Post $post ): array {
		return array(
			'id'       => (int) $post->ID,
			'type'     => $post->post_type,
			'title'    => Guard::title( $post ),
			'status'   => $post->post_status,
			'slug'     => $post->post_name,
			'link'     => (string) get_permalink( $post ),
			'modified' => mysql2date( 'c', $post->post_modified_gmt, false ),
			'builder'  => Site_Detector::post_builder( $post ),
			'locked'   => Settings::is_locked( (int) $post->ID ),
		);
	}

	/**
	 * A few words around the first match of a query.
	 *
	 * @param string $text  Plain text.
	 * @param string $query Query.
	 */
	public static function snippet( string $text, string $query ): string {
		$found = Differ::find_ci( $text, $query );
		if ( null === $found ) {
			return '';
		}
		list( $before, $match ) = $found;
		$lead  = Differ::length( $before ) > 60;
		$start = $lead ? self::last_chars( $before, 60 ) : $before;
		$rest  = substr( $text, strlen( $before ) + strlen( $match ) );
		$after = Differ::cut( $rest, 120 - Differ::length( $start ) );
		return ( $lead ? '…' : '' ) . trim( $start . $match . $after ) . ( strlen( $after ) < strlen( $rest ) ? '…' : '' );
	}

	/**
	 * The last $count characters of a text.
	 *
	 * @param string $text  Text.
	 * @param int    $count Characters.
	 */
	private static function last_chars( string $text, int $count ): string {
		$chars = preg_split( '//u', $text, -1, PREG_SPLIT_NO_EMPTY );
		return is_array( $chars ) ? implode( '', array_slice( $chars, -$count ) ) : substr( $text, -$count );
	}


	/**
	 * Validates a content type the tools may work with.
	 *
	 * @param string $type Requested type.
	 * @return string|WP_Error
	 */
	private function post_type( string $type ) {
		$type   = sanitize_key( $type );
		$object = get_post_type_object( $type );
		if ( ! $object || ( ! $object->show_in_rest && ! $object->public ) || in_array( $type, array( 'attachment', 'revision', 'nav_menu_item' ), true ) ) {
			return new WP_Error( 'pressley_bad_post_type', sprintf( 'There is no content type called "%s" that these tools can use.', $type ), array( 'status' => 404 ) );
		}
		return $type;
	}
}
