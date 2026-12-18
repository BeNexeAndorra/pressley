<?php
/**
 * Navigation menus (classic menus).
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Guard;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * menus-list, menu-item-update, menu-item-add and menu-item-hide.
 *
 * Block themes keep navigation in `wp_navigation` posts instead: those are
 * read and edited with the content and block tools.
 */
final class Menu_Tools extends Tools {

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'menus-list',
				'label'       => 'List menus',
				'description' => 'Lists the navigation menus and their items. On block themes menus are wp_navigation content: use content-list with post_type "wp_navigation".',
				'area'        => 'content',
				'write'       => false,
				'callback'    => array( $this, 'list_menus' ),
			),
			array(
				'name'        => 'menu-item-update',
				'label'       => 'Edit a menu item',
				'description' => 'Changes the label of a menu item, or the address of a custom link.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'item_id' => self::integer( 'Menu item ID from menus-list.' ),
					'title'   => self::string( 'New label.' ),
					'url'     => self::string( 'New address (custom links only).' ),
				),
				'required'    => array( 'item_id' ),
				'callback'    => array( $this, 'update_item' ),
			),
			array(
				'name'        => 'menu-item-add',
				'label'       => 'Add a menu item',
				'description' => 'Adds an item to a menu: either a page/post (object_id) or a custom link (url).',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'menu_id'   => self::integer( 'Menu ID from menus-list.' ),
					'title'     => self::string( 'Label. Optional for pages (their title is used).' ),
					'object_id' => self::integer( 'ID of the page or post to link to.' ),
					'url'       => self::string( 'Address for a custom link.' ),
					'parent'    => self::integer( 'Menu item ID to nest this under.', 0 ),
				),
				'required'    => array( 'menu_id' ),
				'callback'    => array( $this, 'add_item' ),
			),
			array(
				'name'        => 'menu-item-hide',
				'label'       => 'Remove a menu item',
				'description' => 'Takes an item out of a menu. It is kept as a draft so the removal can be undone.',
				'area'        => 'content',
				'write'       => true,
				'destructive' => true,
				'input'       => array(
					'item_id' => self::integer( 'Menu item ID from menus-list.' ),
				),
				'required'    => array( 'item_id' ),
				'callback'    => array( $this, 'hide_item' ),
			),
		);
	}

	/**
	 * Lists menus with their items.
	 *
	 * @return array<string,mixed>
	 */
	public function list_menus(): array {
		$locations = array_flip( array_filter( (array) get_nav_menu_locations() ) );
		$menus     = array();
		foreach ( wp_get_nav_menus() as $menu ) {
			$items = array();
			foreach ( (array) wp_get_nav_menu_items( $menu->term_id ) as $item ) {
				$items[] = array(
					'item_id'   => (int) $item->ID,
					'title'     => $item->title,
					'url'       => $item->url,
					'type'      => $item->type,
					'object_id' => (int) $item->object_id,
					'parent'    => (int) $item->menu_item_parent,
					'position'  => (int) $item->menu_order,
				);
			}
			$menus[] = array(
				'menu_id'  => (int) $menu->term_id,
				'name'     => $menu->name,
				'location' => $locations[ $menu->term_id ] ?? '',
				'items'    => $items,
			);
		}
		return array(
			'menus' => $menus,
			'note'  => wp_is_block_theme() ? 'This is a block theme: its navigation is usually stored as wp_navigation content rather than in these menus.' : '',
		);
	}

	/**
	 * Updates a menu item.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update_item( array $input, Change $change ) {
		$item = $this->item( (int) $input['item_id'] );
		if ( is_wp_error( $item ) ) {
			return $item;
		}
		$protected = $change->protect( 'post', $item->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$fields  = array();
		$current = wp_setup_nav_menu_item( get_post( $item->ID ) );
		$before  = $current->title;
		$after   = $before;
		if ( isset( $input['title'] ) ) {
			$after = sanitize_text_field( (string) $input['title'] );
			wp_update_post(
				wp_slash(
					array(
						'ID'         => $item->ID,
						'post_title' => $after,
					)
				)
			);
			$fields[] = 'post_title';
		}
		if ( isset( $input['url'] ) ) {
			if ( 'custom' !== get_post_meta( $item->ID, '_menu_item_type', true ) ) {
				return new WP_Error( 'pressley_not_custom_link', 'Only custom links have an editable address. This item points to a page or post.', array( 'status' => 409 ) );
			}
			$url = esc_url_raw( (string) $input['url'], array( 'http', 'https', 'mailto', 'tel' ) );
			if ( '' === $url ) {
				return new WP_Error( 'pressley_bad_url', 'That address is not valid. Use http(s), mailto or tel.', array( 'status' => 400 ) );
			}
			if ( ! isset( $input['title'] ) ) {
				$before = (string) $current->url;
				$after  = $url;
			}
			update_post_meta( $item->ID, '_menu_item_url', wp_slash( $url ) );
			$fields[] = 'meta:_menu_item_url';
		}
		if ( ! $fields ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Give a title or url to change.', array( 'status' => 400 ) );
		}
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $item->ID,
				'object_title' => __( 'Menu', 'benexe-pressley' ),
				'before'       => $before,
				'after'        => $after,
				'fields'       => $fields,
			)
		);
		return array(
			'item_id' => $item->ID,
			'title'   => wp_setup_nav_menu_item( get_post( $item->ID ) )->title,
		);
	}

	/**
	 * Adds a menu item.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function add_item( array $input, Change $change ) {
		if ( ! self::can_edit_menus() ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to edit menus.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		$menu = wp_get_nav_menu_object( (int) $input['menu_id'] );
		if ( ! $menu ) {
			return new WP_Error( 'pressley_not_found', 'There is no menu with that ID.', array( 'status' => 404 ) );
		}
		$args = array(
			'menu-item-status'    => 'publish',
			'menu-item-parent-id' => (int) ( $input['parent'] ?? 0 ),
		);
		if ( ! empty( $input['object_id'] ) ) {
			$target = get_post( (int) $input['object_id'] );
			if ( ! $target || ! is_post_type_viewable( $target->post_type ) ) {
				return new WP_Error( 'pressley_not_found', 'object_id must be a page or post that visitors can open.', array( 'status' => 404 ) );
			}
			$args['menu-item-type']      = 'post_type';
			$args['menu-item-object']    = $target->post_type;
			$args['menu-item-object-id'] = $target->ID;
			$args['menu-item-title']     = sanitize_text_field( (string) ( $input['title'] ?? '' ) );
			$label                       = '' !== $args['menu-item-title'] ? $args['menu-item-title'] : Guard::title( $target );
		} elseif ( ! empty( $input['url'] ) && ! empty( $input['title'] ) ) {
			$url = esc_url_raw( (string) $input['url'], array( 'http', 'https', 'mailto', 'tel' ) );
			if ( '' === $url ) {
				return new WP_Error( 'pressley_bad_url', 'That address is not valid. Use http(s), mailto or tel.', array( 'status' => 400 ) );
			}
			$args['menu-item-type']  = 'custom';
			$args['menu-item-url']   = $url;
			$args['menu-item-title'] = sanitize_text_field( (string) $input['title'] );
			$label                   = $args['menu-item-title'];
		} else {
			return new WP_Error( 'pressley_bad_menu_item', 'Give either object_id (a page or post) or both title and url (a custom link).', array( 'status' => 400 ) );
		}
		$item_id = wp_update_nav_menu_item( $menu->term_id, 0, wp_slash( $args ) );
		if ( is_wp_error( $item_id ) ) {
			return $item_id;
		}
		$change->created( 'post', $item_id );
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $item_id,
				'object_title' => $menu->name,
				'before'       => '',
				'after'        => $label,
			)
		);
		return array(
			'item_id' => (int) $item_id,
			'menu_id' => (int) $menu->term_id,
			'title'   => $label,
		);
	}

	/**
	 * Takes an item out of a menu, reversibly.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function hide_item( array $input, Change $change ) {
		$item = $this->item( (int) $input['item_id'] );
		if ( is_wp_error( $item ) ) {
			return $item;
		}
		$protected = $change->protect( 'post', $item->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$title = wp_setup_nav_menu_item( get_post( $item->ID ) )->title;
		wp_update_post(
			array(
				'ID'          => $item->ID,
				'post_status' => 'draft',
			)
		);
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $item->ID,
				'object_title' => __( 'Menu', 'benexe-pressley' ),
				'before'       => $title,
				'after'        => '',
				'fields'       => array( 'post_status' ),
			)
		);
		return array(
			'item_id' => $item->ID,
			'removed' => true,
		);
	}

	/**
	 * Whether the caller may change menu items. Pressley treats the labels and
	 * links of a menu as content, so the Editor-level capability to edit other
	 * people's pages is enough here; WordPress itself ties menus to
	 * edit_theme_options, which the assistant's role does not hold.
	 */
	private static function can_edit_menus(): bool {
		return current_user_can( 'edit_theme_options' ) || current_user_can( 'edit_others_pages' );
	}

	/**
	 * Loads a menu item the current user may edit.
	 *
	 * @param int $item_id Menu item ID.
	 * @return \WP_Post|WP_Error
	 */
	private function item( int $item_id ) {
		$post = get_post( $item_id );
		if ( ! $post || 'nav_menu_item' !== $post->post_type ) {
			return new WP_Error( 'pressley_not_found', 'There is no menu item with that ID.', array( 'status' => 404 ) );
		}
		if ( ! self::can_edit_menus() ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to edit menus.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		return $post;
	}
}
