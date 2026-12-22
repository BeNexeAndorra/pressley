<?php
/**
 * Multilingual sites: languages and translations.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Assistant_User;
use Pressley\Change;
use Pressley\Changes;
use Pressley\Differ;
use Pressley\Guard;
use Pressley\Html_Guard;
use Pressley\Settings;
use Pressley\Site_Detector;
use Pressley\Snapshots;
use WP_Error;
use WP_Post;

defined( 'ABSPATH' ) || exit;

/**
 * languages-list, translations-get, translation-create and language-set.
 *
 * Polylang is supported and tested. WPML is implemented against its
 * documented public hooks (wpml_active_languages, wpml_default_language,
 * wpml_element_type, wpml_element_language_details,
 * wpml_set_element_language_details, wpml_element_trid,
 * wpml_get_element_translations, wpml_object_id) and has NOT been tested
 * against a live WPML site.
 *
 * How Undo stays consistent with Polylang. Polylang keeps a post's language
 * as a term of the `language` taxonomy, and a translation group as one term of
 * `post_translations` whose description maps language codes to post IDs and
 * to which every member is attached. translation-create never edits an
 * existing group in place (a snapshot cannot put a term description back):
 * it copies every current member (only their group membership is restored on
 * Undo), creates a fresh group term registered as created by the change,
 * moves the members to it and links them with Polylang's API. Undo then moves
 * the members back to their untouched previous group, deletes the new group
 * and bins the new post, so no group points at a removed translation. When a
 * later translation-create has already moved the group on, undoing the older
 * one leaves the members in the newer group and only takes the removed
 * translation out of it (see after_undo()).
 *
 * Moving a page to another translation group changes what it links to (its
 * language switcher, the alternate-language links search engines read), so
 * translation-create treats every member of the group as modified: it is
 * refused when any of them is locked, may not be edited by the assistant or
 * has a change waiting for approval, and that is checked before anything is
 * copied or written.
 */
final class Translation_Tools extends Tools {

	/**
	 * Polylang's taxonomy for translation groups.
	 */
	private const GROUP_TAXONOMY = 'post_translations';

	/**
	 * Polylang's taxonomy for post languages.
	 */
	private const LANGUAGE_TAXONOMY = 'language';

	/**
	 * Content types these tools never translate (handled elsewhere or not content).
	 */
	private const EXCLUDED_TYPES = array( 'attachment', 'revision', 'nav_menu_item', 'product', 'product_variation' );

	/**
	 * Active multilingual plugin: "polylang" or "wpml".
	 *
	 * @var string
	 */
	private string $plugin;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->plugin = Site_Detector::multilingual_plugin();
		self::register_hooks();
	}

	/**
	 * Hooks needed whenever a change is undone. Safe to call more than once.
	 */
	public static function register_hooks(): void {
		if ( false === has_action( 'pressley_change_undone', array( __CLASS__, 'after_undo' ) ) ) {
			add_action( 'pressley_change_undone', array( __CLASS__, 'after_undo' ), 10, 1 );
		}
	}

	/**
	 * After a Polylang translation-create was undone: members that a later
	 * translation-create had already moved to a newer group go back to that
	 * group (the undo put back the group they had before this change), and the
	 * removed translation is taken out of whatever group it is still in. The
	 * newer translation stays linked and no group lists the removed one.
	 *
	 * @param int $change_id Change that was undone.
	 */
	public static function after_undo( $change_id ): void {
		$change_id = (int) $change_id;
		$row       = Changes::get( $change_id );
		if ( ! $row || 'translation-create' !== $row['tool'] || ! function_exists( 'pll_save_post_translations' ) || ! function_exists( 'pll_get_post_translations' ) ) {
			return;
		}
		$group   = 0;
		$created = array();
		foreach ( Snapshots::for_change( $change_id, 'before' ) as $snapshot ) {
			if ( empty( $snapshot['payload']['created'] ) ) {
				continue;
			}
			if ( 'term' === $snapshot['object_type'] && self::GROUP_TAXONOMY === ( $snapshot['payload']['taxonomy'] ?? '' ) ) {
				$group = (int) $snapshot['object_id'];
			} elseif ( 'post' === $snapshot['object_type'] ) {
				$created[] = (int) $snapshot['object_id'];
			}
		}
		if ( ! $group ) {
			// Not a Polylang translation group (WPML).
			return;
		}

		$was                  = Snapshots::$restoring;
		Snapshots::$restoring = true;
		try {
			// The copies taken just before the undo say which group each member was in.
			foreach ( Snapshots::for_change( $change_id, 'after' ) as $snapshot ) {
				if ( 'post' !== $snapshot['object_type'] || ! get_post( (int) $snapshot['object_id'] ) ) {
					continue;
				}
				$terms = array_map( 'intval', (array) ( $snapshot['payload']['terms'][ self::GROUP_TAXONOMY ] ?? array() ) );
				$later = $terms ? (int) $terms[0] : 0;
				if ( $later > 0 && $later !== $group && term_exists( $later, self::GROUP_TAXONOMY ) ) {
					wp_set_object_terms( (int) $snapshot['object_id'], $later, self::GROUP_TAXONOMY );
				}
			}
			foreach ( $created as $post_id ) {
				if ( ! get_post( $post_id ) ) {
					continue;
				}
				$others = array();
				foreach ( (array) pll_get_post_translations( $post_id ) as $code => $member ) {
					if ( (int) $member !== $post_id ) {
						$others[ (string) $code ] = (int) $member;
					}
				}
				if ( $others ) {
					// Saving the group without it unlinks it and rewrites the group's list.
					pll_save_post_translations( $others );
				}
				wp_set_object_terms( $post_id, array(), self::GROUP_TAXONOMY );
			}
		} finally {
			Snapshots::$restoring = $was;
		}
	}

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		$codes    = array_column( $this->languages(), 'code' );
		$language = self::string( 'Language code from pressley/languages-list, e.g. "en".', $codes );
		return array(
			array(
				'name'        => 'languages-list',
				'label'       => 'List the site languages',
				'description' => 'Lists the languages of this multilingual site (code, name, locale) and which one is the default.',
				'area'        => 'content',
				'write'       => false,
				'callback'    => array( $this, 'list_languages' ),
			),
			array(
				'name'        => 'translations-get',
				'label'       => 'Show the translations of a page',
				'description' => 'For one page or post: its language, its translations in every other language (ID, title, status, whether locked), the languages it is not translated into yet (missing) and the languages that already have a translation the assistant is not allowed to open (not_readable).',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'id' => self::integer( 'Page or post ID.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'get_translations' ),
			),
			array(
				'name'        => 'translation-create',
				'label'       => 'Create a translation',
				'description' => 'Creates the translation of a page or post into another language from the title and content you provide (translate them yourself first), and links it to the original so the site shows it as its translation. It is saved as a draft unless status says otherwise. The template, the featured image and the parent page (when the parent is already translated) are copied from the original. The content of the original is not modified, but linking changes which pages it and its other translations point to, so it is refused when the original or any of its translations is a locked page (translations-get shows "locked"). Pages built with Elementor cannot have their layout rebuilt: the tool refuses unless confirm_without_layout is true, and then creates a plain block draft.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'                     => self::integer( 'ID of the page or post to translate.' ),
					'language'               => $language,
					'title'                  => self::string( 'Translated title.' ),
					'content'                => self::string( 'Translated content as block markup or simple HTML. Keep the block structure of the original when it has one.' ),
					'excerpt'                => self::string( 'Translated short summary.' ),
					'slug'                   => self::string( 'URL slug in the new language. Default: made from the title.' ),
					'status'                 => self::string( 'draft (default), pending, private or publish.', array( 'draft', 'pending', 'private', 'publish' ) ),
					'confirm_without_layout' => self::boolean( 'Only for Elementor pages: set to true, after telling the person, to create a plain draft without the Elementor layout.' ),
				),
				'required'    => array( 'id', 'language', 'title' ),
				'callback'    => array( $this, 'create_translation' ),
			),
			array(
				'name'        => 'language-set',
				'label'       => 'Set the language of a page',
				'description' => 'Gives a language to a page or post that has none yet (translations-get says "language": null). It does not change the language of an item that already has one.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'       => self::integer( 'Page or post ID.' ),
					'language' => $language,
				),
				'required'    => array( 'id', 'language' ),
				'callback'    => array( $this, 'set_language' ),
			),
		);
	}

	/**
	 * Lists the site languages.
	 *
	 * @return array<string,mixed>
	 */
	public function list_languages(): array {
		return array(
			'plugin'    => $this->plugin,
			'default'   => $this->default_language(),
			'languages' => $this->languages(),
		);
	}

	/**
	 * Language and translations of one item.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function get_translations( array $input ) {
		$post = Guard::authorize_post( (int) $input['id'], 'read_post' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$translatable = $this->check_type( $post );
		if ( is_wp_error( $translatable ) ) {
			return $translatable;
		}

		$language     = $this->post_language( $post );
		$group        = '' !== $language ? $this->post_translations( $post ) : array();
		$translations = array();
		$missing      = array();
		$unreadable   = array();
		foreach ( $this->languages() as $item ) {
			$code = $item['code'];
			if ( $code === $language ) {
				continue;
			}
			$other = isset( $group[ $code ] ) ? get_post( (int) $group[ $code ] ) : null;
			if ( ! $other instanceof WP_Post || $other->ID === $post->ID ) {
				$missing[] = $code;
				continue;
			}
			if ( ! current_user_can( 'read_post', $other->ID ) ) {
				// Taken, but nothing about it may be shown.
				$unreadable[] = $code;
				continue;
			}
			$back                  = $this->post_translations( $other );
			$translations[ $code ] = array(
				'id'          => (int) $other->ID,
				'title'       => Guard::title( $other ),
				'status'      => $other->post_status,
				'link'        => (string) get_permalink( $other ),
				'builder'     => Site_Detector::post_builder( $other ),
				'locked'      => Settings::is_locked( (int) $other->ID ),
				'linked_back' => (int) ( $back[ $language ] ?? 0 ) === (int) $post->ID,
			);
		}

		$result = array_merge(
			Content_Tools::summarize( $post ),
			array(
				'language'      => '' !== $language ? $language : null,
				'language_name' => '' !== $language ? $this->language_name( $language ) : null,
				'translations'  => (object) $translations,
				'missing'       => $missing,
				'not_readable'  => $unreadable,
				'plugin'        => $this->plugin,
			)
		);
		if ( '' === $language ) {
			$result['note'] = 'This item has no language yet. Give it one with pressley/language-set before creating translations.';
		} elseif ( $unreadable ) {
			$result['note'] = 'The languages in not_readable already have a translation that the assistant is not allowed to open. Do not create another one: the site owner can update it in WordPress.';
		}
		return $result;
	}

	/**
	 * Creates a translation of a post.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function create_translation( array $input, Change $change ) {
		// Its content is never modified; its group membership is checked below with every other member's.
		$source = Guard::authorize_post( (int) $input['id'], 'read_post' );
		if ( is_wp_error( $source ) ) {
			return $source;
		}
		$translatable = $this->check_type( $source );
		if ( is_wp_error( $translatable ) ) {
			return $translatable;
		}
		$target = $this->valid_language( (string) $input['language'] );
		if ( is_wp_error( $target ) ) {
			return $target;
		}
		$source_language = $this->post_language( $source );
		if ( '' === $source_language ) {
			return new WP_Error( 'pressley_no_language', sprintf( '"%s" has no language yet, so it cannot be linked to a translation. Give it one first with pressley/language-set.', Guard::title( $source ) ), array( 'status' => 409 ) );
		}
		if ( $target === $source_language ) {
			return new WP_Error( 'pressley_same_language', sprintf( '"%1$s" is already in %2$s. Choose another language.', Guard::title( $source ), $this->language_name( $target ) ), array( 'status' => 409 ) );
		}
		$members = $this->post_translations( $source );
		if ( isset( $members[ $target ] ) && (int) $members[ $target ] !== $source->ID ) {
			$existing = get_post( (int) $members[ $target ] );
			if ( $existing instanceof WP_Post && ! current_user_can( 'read_post', $existing->ID ) ) {
				return new WP_Error(
					'pressley_translation_exists',
					sprintf( '"%1$s" already has a %2$s translation, which the assistant is not allowed to open, so nothing was created. Do not try again: tell the person the site owner can update that translation in WordPress.', Guard::title( $source ), $this->language_name( $target ) ),
					array( 'status' => 409 )
				);
			}
			if ( $existing instanceof WP_Post ) {
				return new WP_Error(
					'pressley_translation_exists',
					sprintf( '"%1$s" already has a %2$s translation: "%3$s" (ID %4$d, status %5$s). Edit that one with pressley/content-update instead.', Guard::title( $source ), $this->language_name( $target ), Guard::title( $existing ), $existing->ID, $existing->post_status ),
					array(
						'status' => 409,
						'id'     => (int) $existing->ID,
					)
				);
			}
		}
		$members[ $source_language ] = $source->ID;
		$allowed                     = $this->authorize_members( $members, $source, $change );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}
		if ( 'elementor' === Site_Detector::post_builder( $source ) && empty( $input['confirm_without_layout'] ) ) {
			return new WP_Error(
				'pressley_elementor_layout',
				sprintf( '"%s" is built with Elementor. These tools cannot rebuild its Elementor layout in another language: the translation would be a plain block page with only the title and text you provide. Tell the person this. If they agree, call again with confirm_without_layout set to true; otherwise the owner can duplicate and translate it in Elementor.', Guard::title( $source ) ),
				array( 'status' => 409 )
			);
		}

		$object = get_post_type_object( $source->post_type );
		if ( ! $object || ! current_user_can( $object->cap->create_posts ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to create this kind of content.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		$title = sanitize_text_field( (string) $input['title'] );
		if ( '' === $title ) {
			return new WP_Error( 'pressley_missing_title', 'Give the translation a title.', array( 'status' => 400 ) );
		}
		$status = (string) ( $input['status'] ?? 'draft' );
		if ( ! in_array( $status, array( 'draft', 'pending', 'private', 'publish' ), true ) ) {
			$status = 'draft';
		}
		if ( 'publish' === $status && ! current_user_can( $object->cap->publish_posts ) ) {
			$status = 'pending';
		}
		$content = (string) ( $input['content'] ?? '' );

		$excerpt = (string) ( $input['excerpt'] ?? '' );
		$valid   = Html_Guard::validate_change( '', $excerpt, (string) $source->post_excerpt );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		// A translation keeps the look of the page it translates.
		$valid = Html_Guard::validate_change( '', $content, (string) $source->post_content );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}

		$notes  = array();
		$parent = 0;
		if ( $source->post_parent > 0 ) {
			$parent = $this->translation_of( (int) $source->post_parent, $target, $source->post_type );
			if ( ! $parent || ! current_user_can( 'read_post', $parent ) ) {
				$parent  = 0;
				$notes[] = sprintf( 'The parent page of the original has no %s translation yet, so this translation was created at the top level.', $this->language_name( $target ) );
			}
		}
		$template = (string) get_post_meta( $source->ID, '_wp_page_template', true );
		if ( '' === $template || 'default' === $template || str_starts_with( $template, 'elementor_' ) ) {
			$template = '';
		}
		$thumbnail = (int) get_post_thumbnail_id( $source );
		if ( $thumbnail > 0 ) {
			$translated = $this->translation_of( $thumbnail, $target, 'attachment' );
			$thumbnail  = $translated > 0 ? $translated : $thumbnail;
		}

		// Polylang: copy every member of the group and prepare a fresh group (see the class comment).
		$group = 0;
		if ( 'polylang' === $this->plugin ) {
			foreach ( $members as $member ) {
				$protected = $change->protect( 'post', (int) $member );
				if ( is_wp_error( $protected ) ) {
					return $protected;
				}
			}
			$term = wp_insert_term( uniqid( 'pll_' ), self::GROUP_TAXONOMY );
			if ( is_wp_error( $term ) ) {
				return new WP_Error( 'pressley_link_failed', 'The translation group could not be prepared, so nothing was created.', array( 'status' => 500 ) );
			}
			$group = (int) $term['term_id'];
			// Registered before the post, so that "Apply again" refuses before touching anything.
			$change->created( 'term', $group, array( 'taxonomy' => self::GROUP_TAXONOMY ) );
		}

		$post_id = wp_insert_post(
			wp_slash(
				array(
					'post_type'      => $source->post_type,
					'post_title'     => $title,
					'post_content'   => $content,
					'post_excerpt'   => wp_kses_post( $excerpt ),
					'post_status'    => $status,
					'post_name'      => isset( $input['slug'] ) ? sanitize_title( (string) $input['slug'] ) : '',
					'post_parent'    => $parent,
					'menu_order'     => (int) $source->menu_order,
					'comment_status' => $source->comment_status,
				)
			),
			true
		);
		if ( is_wp_error( $post_id ) ) {
			return $post_id;
		}
		$change->created( 'post', $post_id );

		$linked = 'polylang' === $this->plugin
			? $this->link_polylang( (int) $post_id, $target, $members, $group, $source_language )
			: $this->link_wpml( (int) $post_id, $target, $source, $source_language );
		if ( is_wp_error( $linked ) ) {
			return $linked;
		}

		$copied = array();
		if ( '' !== $template ) {
			update_post_meta( $post_id, '_wp_page_template', $template );
			$copied[] = 'template';
		}
		if ( $thumbnail > 0 && wp_attachment_is_image( $thumbnail ) ) {
			set_post_thumbnail( $post_id, $thumbnail );
			$copied[] = 'featured_image';
		}
		if ( $parent > 0 ) {
			$copied[] = 'parent';
		}
		if ( 'elementor' === Site_Detector::post_builder( $source ) ) {
			$notes[] = 'The original is an Elementor page; this translation is a plain block page without its layout.';
		}

		$post = get_post( $post_id );
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post_id,
				'object_title' => Guard::title( $post ),
				'summary'      => sprintf(
					/* translators: 1: language name, e.g. "English"; 2: title of the original page. */
					__( '%1$s translation of “%2$s” created', 'benexe-pressley' ),
					$this->language_name( $target ),
					Guard::title( $source )
				),
				'before'       => '',
				'after'        => Differ::clip( Differ::plain( $content ), 200 ),
				// Only group membership of the copied originals is put back on Undo; their content is never touched.
				'fields'       => array( 'terms:' . self::GROUP_TAXONOMY ),
			)
		);

		$result = array_merge(
			Content_Tools::summarize( $post ),
			array(
				'language'       => $target,
				'translation_of' => (int) $source->ID,
				'copied'         => $copied,
			)
		);
		if ( $notes ) {
			$result['notes'] = $notes;
		}
		return $result;
	}

	/**
	 * Gives a language to an item that has none.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function set_language( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$translatable = $this->check_type( $post );
		if ( is_wp_error( $translatable ) ) {
			return $translatable;
		}
		$code = $this->valid_language( (string) $input['language'] );
		if ( is_wp_error( $code ) ) {
			return $code;
		}
		$current = $this->post_language( $post );
		if ( '' !== $current ) {
			return new WP_Error(
				'pressley_has_language',
				sprintf( '"%1$s" is already in %2$s. These tools only give a language to items that have none: changing it would break the links to its translations.', Guard::title( $post ), $this->language_name( $current ) ),
				array( 'status' => 409 )
			);
		}

		$description = array(
			'object_type'  => 'post',
			'object_id'    => $post->ID,
			'object_title' => Guard::title( $post ),
			'summary'      => sprintf(
				/* translators: 1: language name, e.g. "Català"; 2: page title. */
				__( 'Language set to %1$s: %2$s', 'benexe-pressley' ),
				$this->language_name( $code ),
				Guard::title( $post )
			),
			'before'       => __( 'No language', 'benexe-pressley' ),
			'after'        => $this->language_name( $code ),
		);

		if ( 'polylang' === $this->plugin ) {
			$protected = $change->protect( 'post', $post->ID );
			if ( is_wp_error( $protected ) ) {
				return $protected;
			}
			pll_set_post_language( $post->ID, $code );
			// Undo puts back only the language, never the content.
			$description['fields'] = array( 'terms:' . self::LANGUAGE_TAXONOMY );
		} else {
			// WPML keeps languages in its own table, which a snapshot can neither restore nor hold back for review. Not tested live.
			if ( Guard::requires_approval() ) {
				return new WP_Error(
					'pressley_approval_required',
					sprintf( 'On this site the owner reviews every change before it goes live, and a language set in WPML cannot be held back for review, so nothing was changed. Tell the person: the site owner can set the language of "%s" in WPML.', Guard::title( $post ) ),
					array( 'status' => 403 )
				);
			}
			do_action(
				// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
				'wpml_set_element_language_details',
				array(
					'element_id'           => $post->ID,
					'element_type'         => $this->wpml_element_type( $post->post_type ),
					'trid'                 => false,
					'language_code'        => $code,
					'source_language_code' => null,
				)
			);
			$description['not_undoable'] = true;
		}

		if ( $this->post_language( $post ) !== $code ) {
			return new WP_Error( 'pressley_language_failed', 'The multilingual plugin did not accept the language, so nothing was changed.', array( 'status' => 500 ) );
		}
		$change->describe( $description );

		return array_merge(
			Content_Tools::summarize( $post ),
			array(
				'language'      => $code,
				'language_name' => $this->language_name( $code ),
			)
		);
	}

	/**
	 * Checks, before anything is copied or written, that every member of the
	 * group (the original included) may have its translations changed: none is
	 * locked and, with Polylang, where every member is moved to a new group,
	 * the assistant may edit each one and none has a change waiting for
	 * approval.
	 *
	 * @param array<string,int> $members Members of the group (code => ID), source included.
	 * @param WP_Post           $source  Original.
	 * @param Change            $change  Change being recorded.
	 * @return true|WP_Error
	 */
	private function authorize_members( array $members, WP_Post $source, Change $change ) {
		foreach ( $members as $member_id ) {
			$member = get_post( (int) $member_id );
			if ( ! $member instanceof WP_Post ) {
				continue;
			}
			if ( Settings::is_locked( (int) $member->ID ) ) {
				if ( $member->ID === $source->ID ) {
					$which = sprintf( '"%s" is a locked page', Guard::title( $source ) );
				} elseif ( current_user_can( 'read_post', $member->ID ) ) {
					$which = sprintf( 'its translation "%s" is a locked page', Guard::title( $member ) );
				} else {
					$which = 'one of its translations is a locked page';
				}
				return new WP_Error(
					'pressley_page_locked',
					sprintf( 'Nothing was created: %1$s. Linking a new translation to "%2$s" would change which pages that locked page links to (its language switcher and the alternate-language links search engines read), and the assistant can never modify a locked page. Tell the person: the site owner can unlock it in BeNexe Pressley → Permissions, or create the translation themselves.', $which, Guard::title( $source ) ),
					array( 'status' => 403 )
				);
			}
			if ( 'polylang' !== $this->plugin ) {
				continue;
			}
			$allowed = Guard::authorize_post( (int) $member->ID );
			if ( is_wp_error( $allowed ) ) {
				return $allowed;
			}
			if ( Assistant_User::is_current() ) {
				$pending = Changes::pending_conflict( 'post', (string) $member->ID, $change->id );
				if ( $pending ) {
					return Change::pending_error( $pending );
				}
			}
		}
		return true;
	}

	/**
	 * Links a new Polylang post to its group, in a fresh group term.
	 *
	 * @param int               $post_id         New post.
	 * @param string            $target          Its language.
	 * @param array<string,int> $members         Current members of the group (code => ID), source included.
	 * @param int               $group           Fresh `post_translations` term.
	 * @param string            $source_language Language of the original.
	 * @return true|WP_Error
	 */
	private function link_polylang( int $post_id, string $target, array $members, int $group, string $source_language ) {
		pll_set_post_language( $post_id, $target );
		foreach ( $members as $member ) {
			wp_set_object_terms( (int) $member, $group, self::GROUP_TAXONOMY );
		}
		// The original first: Polylang links everything around the first ID.
		$translations = array( $source_language => (int) $members[ $source_language ] ) + array_map( 'intval', $members );
		$translations[ $target ] = $post_id;
		pll_save_post_translations( $translations );

		$linked = (array) pll_get_post_translations( $post_id );
		if ( (int) ( $linked[ $source_language ] ?? 0 ) !== (int) $members[ $source_language ] || (int) ( $linked[ $target ] ?? 0 ) !== $post_id ) {
			return new WP_Error( 'pressley_link_failed', 'Polylang did not accept the link between the original and the translation, so nothing was created.', array( 'status' => 500 ) );
		}
		return true;
	}

	/**
	 * Links a new WPML post to the translation group of the original.
	 * Not tested against a live WPML site.
	 *
	 * @param int     $post_id         New post.
	 * @param string  $target          Its language.
	 * @param WP_Post $source          Original.
	 * @param string  $source_language Language of the original.
	 * @return true|WP_Error
	 */
	private function link_wpml( int $post_id, string $target, WP_Post $source, string $source_language ) {
		$type    = $this->wpml_element_type( $source->post_type );
		$details = apply_filters(
			// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
			'wpml_element_language_details',
			null,
			array(
				'element_id'   => $source->ID,
				'element_type' => $source->post_type,
			)
		);
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
		$trid    = is_object( $details ) && ! empty( $details->trid ) ? (int) $details->trid : (int) apply_filters( 'wpml_element_trid', null, $source->ID, $type );
		if ( ! $trid ) {
			return new WP_Error( 'pressley_link_failed', 'WPML has no translation group for the original, so nothing was created.', array( 'status' => 500 ) );
		}
		do_action(
			// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
			'wpml_set_element_language_details',
			array(
				'element_id'           => $post_id,
				'element_type'         => $type,
				'trid'                 => $trid,
				'language_code'        => $target,
				'source_language_code' => $source_language,
			)
		);
		$linked = $this->post_translations( get_post( $post_id ) );
		if ( (int) ( $linked[ $source_language ] ?? 0 ) !== (int) $source->ID ) {
			return new WP_Error( 'pressley_link_failed', 'WPML did not accept the link between the original and the translation, so nothing was created.', array( 'status' => 500 ) );
		}
		return true;
	}

	/**
	 * Refuses content types these tools do not translate.
	 *
	 * @param WP_Post $post Post.
	 * @return true|WP_Error
	 */
	private function check_type( WP_Post $post ) {
		if ( in_array( $post->post_type, self::EXCLUDED_TYPES, true ) || in_array( $post->post_type, Assistant_User::DESIGN_POST_TYPES, true ) ) {
			return new WP_Error( 'pressley_not_translatable', sprintf( 'Items of type "%s" are not translated with these tools.', $post->post_type ), array( 'status' => 409 ) );
		}
		if ( ! $this->is_translated_type( $post->post_type ) ) {
			return new WP_Error( 'pressley_not_translatable', sprintf( 'The multilingual plugin does not translate items of type "%s" on this site. The site owner can switch that on in its settings.', $post->post_type ), array( 'status' => 409 ) );
		}
		return true;
	}

	/**
	 * Validates a language code.
	 *
	 * @param string $code Requested code.
	 * @return string|WP_Error
	 */
	private function valid_language( string $code ) {
		$code  = sanitize_key( $code );
		$codes = array_column( $this->languages(), 'code' );
		if ( ! in_array( $code, $codes, true ) ) {
			return new WP_Error( 'pressley_bad_language', sprintf( 'This site has no language "%1$s". Its languages are: %2$s.', $code, implode( ', ', $codes ) ), array( 'status' => 400 ) );
		}
		return $code;
	}

	/**
	 * Site languages.
	 *
	 * @return array<int,array{code:string,name:string,locale:string,default:bool}>
	 */
	private function languages(): array {
		$default = $this->default_language();
		$out     = array();
		if ( 'polylang' === $this->plugin ) {
			$codes   = (array) pll_languages_list( array( 'fields' => 'slug' ) );
			$names   = (array) pll_languages_list( array( 'fields' => 'name' ) );
			$locales = (array) pll_languages_list( array( 'fields' => 'locale' ) );
			foreach ( $codes as $index => $code ) {
				$out[] = array(
					'code'    => (string) $code,
					'name'    => (string) ( $names[ $index ] ?? $code ),
					'locale'  => (string) ( $locales[ $index ] ?? '' ),
					'default' => $default === $code,
				);
			}
			return $out;
		}
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
		$list = apply_filters( 'wpml_active_languages', null, array( 'skip_missing' => 0 ) );
		foreach ( is_array( $list ) ? $list : array() as $key => $item ) {
			$code  = (string) ( $item['language_code'] ?? $item['code'] ?? $key );
			$out[] = array(
				'code'    => $code,
				'name'    => (string) ( $item['native_name'] ?? $item['translated_name'] ?? $code ),
				'locale'  => (string) ( $item['default_locale'] ?? '' ),
				'default' => $default === $code,
			);
		}
		return $out;
	}

	/**
	 * Default language code.
	 */
	private function default_language(): string {
		if ( 'polylang' === $this->plugin ) {
			return (string) pll_default_language( 'slug' );
		}
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
		return (string) apply_filters( 'wpml_default_language', null );
	}

	/**
	 * Name of a language, or its code when unknown.
	 *
	 * @param string $code Language code.
	 */
	private function language_name( string $code ): string {
		foreach ( $this->languages() as $item ) {
			if ( $item['code'] === $code ) {
				return $item['name'];
			}
		}
		return $code;
	}

	/**
	 * Language code of a post, or '' when it has none.
	 *
	 * @param WP_Post $post Post.
	 */
	private function post_language( WP_Post $post ): string {
		if ( 'polylang' === $this->plugin ) {
			return (string) pll_get_post_language( $post->ID, 'slug' );
		}
		$details = apply_filters(
			// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
			'wpml_element_language_details',
			null,
			array(
				'element_id'   => $post->ID,
				'element_type' => $post->post_type,
			)
		);
		return is_object( $details ) && ! empty( $details->language_code ) ? (string) $details->language_code : '';
	}

	/**
	 * Translation group of a post: language code => post ID, the post included.
	 *
	 * @param WP_Post|null $post Post.
	 * @return array<string,int>
	 */
	private function post_translations( ?WP_Post $post ): array {
		if ( ! $post ) {
			return array();
		}
		if ( 'polylang' === $this->plugin ) {
			return array_map( 'intval', (array) pll_get_post_translations( $post->ID ) );
		}
		$type = $this->wpml_element_type( $post->post_type );
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
		$trid = apply_filters( 'wpml_element_trid', null, $post->ID, $type );
		if ( ! $trid ) {
			return array();
		}
		$out = array();
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
		foreach ( (array) apply_filters( 'wpml_get_element_translations', null, $trid, $type ) as $code => $row ) {
			if ( is_object( $row ) && ! empty( $row->element_id ) ) {
				$out[ (string) ( $row->language_code ?? $code ) ] = (int) $row->element_id;
			}
		}
		return $out;
	}

	/**
	 * Whether the plugin translates a content type.
	 *
	 * @param string $post_type Post type.
	 */
	private function is_translated_type( string $post_type ): bool {
		if ( 'polylang' === $this->plugin ) {
			return (bool) pll_is_translated_post_type( $post_type );
		}
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
		$answer = apply_filters( 'wpml_is_translated_post_type', null, $post_type );
		return null === $answer ? true : (bool) $answer;
	}

	/**
	 * ID of the translation of an object into a language, or 0.
	 *
	 * @param int    $object_id Post or attachment ID.
	 * @param string $code      Language code.
	 * @param string $post_type Its post type.
	 */
	private function translation_of( int $object_id, string $code, string $post_type ): int {
		if ( 'polylang' === $this->plugin ) {
			return (int) pll_get_post( $object_id, $code );
		}
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
		return (int) apply_filters( 'wpml_object_id', $object_id, $post_type, false, $code );
	}

	/**
	 * WPML element type of a post type ("post_page").
	 *
	 * @param string $post_type Post type.
	 */
	private function wpml_element_type( string $post_type ): string {
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WPML's public hook API.
		$type = apply_filters( 'wpml_element_type', $post_type );
		return is_string( $type ) && $type !== $post_type ? $type : 'post_' . $post_type;
	}
}
