<?php
/**
 * Advanced Custom Fields.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Differ;
use Pressley\Guard;
use Pressley\Html_Guard;
use Pressley\Settings;
use Pressley\Snapshots;
use WP_Error;
use WP_Post;

defined( 'ABSPATH' ) || exit;

/**
 * acf-fields-get and acf-fields-update.
 *
 * Values are written with ACF's own API (update_field with the field key), so
 * ACF's formatting and hooks run as they would from the editor. ACF keeps each
 * value under the field name and a reference to the field under "_<name>":
 * both are copied before anything is written, so Undo restores them exactly.
 */
final class Acf_Tools extends Tools {

	/**
	 * Field types Pressley can write.
	 */
	private const WRITABLE = array( 'text', 'textarea', 'number', 'email', 'url', 'true_false', 'select', 'radio', 'checkbox', 'button_group', 'date_picker', 'time_picker', 'wysiwyg', 'image', 'file', 'group' );

	/**
	 * Field types whose value is a choice among the field's options.
	 */
	private const CHOICE_TYPES = array( 'select', 'radio', 'checkbox', 'button_group' );

	/**
	 * Field types that only arrange the edit screen and hold no value.
	 */
	private const LAYOUT_TYPES = array( 'tab', 'message', 'accordion' );

	/**
	 * Field types whose value is never shown (it may be a secret).
	 */
	private const HIDDEN_TYPES = array( 'password' );

	/**
	 * Read-only field types whose stored value is flat (IDs, a link, a colour,
	 * a date…) and can be shown to the model as it is. Container types such as
	 * repeater, flexible content and clone are deliberately not listed: their
	 * value can include sub-fields of a hidden type.
	 */
	private const SHOWN_AS_STORED = array( 'relationship', 'post_object', 'page_link', 'taxonomy', 'user', 'link', 'color_picker', 'date_time_picker', 'range', 'oembed', 'google_map', 'gallery', 'icon_picker' );

	/**
	 * Most fields one call may change.
	 */
	private const MAX_FIELDS = 30;

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'acf-fields-get',
				'label'       => 'Read custom fields',
				'description' => 'Lists the Advanced Custom Fields (ACF) of a page, post or product: label, name, key, type, current value, instructions, allowed choices and limits, and whether Pressley can edit each one. Read this before pressley/acf-fields-update and use the field names it returns.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'id' => self::integer( 'Page, post or product ID.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'get_fields' ),
			),
			array(
				'name'        => 'acf-fields-update',
				'label'       => 'Update custom fields',
				'description' => 'Sets one or several Advanced Custom Fields (ACF) of a page, post or product, by field name (as listed by pressley/acf-fields-get). Values: text as a string; number as a number within the field\'s min/max/step; true_false as true or false; select, radio, checkbox and button group as one of the listed choice values (a list for checkbox and multiple selects); date_picker as "YYYY-MM-DD"; time_picker as "HH:MM" or "HH:MM:SS"; image and file as a media ID (pressley/media-list); url as a full https:// address; wysiwyg as simple HTML. For a group field pass an object of its sub-field names, e.g. {"reservations": {"phone": "+376 000 000"}}: only those sub-fields change. Pass null to empty a field. Every value is checked first: if one is refused, nothing is changed.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'     => self::integer( 'Page, post or product ID.' ),
					'fields' => array(
						'type'                 => 'object',
						'description'          => 'New values by field name, e.g. {"opening_hours": "12–16 h", "menu_price": 16, "terrace_open": true}.',
						'minProperties'        => 1,
						'maxProperties'        => self::MAX_FIELDS,
						'additionalProperties' => true,
					),
				),
				'required'    => array( 'id', 'fields' ),
				'callback'    => array( $this, 'update_fields' ),
			),
		);
	}

	/**
	 * Reads the fields of one item.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function get_fields( array $input ) {
		$post = Guard::authorize_post( (int) $input['id'], 'read_post' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$fields = array();
		foreach ( self::fields_for( $post ) as $field ) {
			$fields[] = self::present( $field, \acf_get_value( $post->ID, $field ) );
		}
		$locked      = Settings::is_locked( (int) $post->ID );
		$content_off = ! Settings::area_enabled( 'content' );
		$store_off   = self::is_product( $post ) && ! Settings::area_enabled( 'store' );
		$can_edit    = ! $locked && ! $content_off && ! $store_off && current_user_can( 'edit_post', $post->ID );
		$result      = array(
			'id'       => (int) $post->ID,
			'type'     => $post->post_type,
			'title'    => Guard::title( $post ),
			'locked'   => $locked,
			'can_edit' => $can_edit,
			'fields'   => $fields,
		);
		if ( ! $fields ) {
			$result['note'] = 'No custom fields are attached to this item.';
		} elseif ( $locked ) {
			$result['note'] = 'The site owner locked this page: its fields can be read but never changed by the assistant.';
		} elseif ( $content_off ) {
			$result['note'] = 'The site owner has switched off "Content" for the assistant, so these fields can be read but not changed. It can be turned on in BeNexe Pressley → Permissions.';
		} elseif ( $store_off ) {
			$result['note'] = 'The site owner has switched off "Store" for the assistant, so the fields of this product can be read but not changed. It can be turned on in BeNexe Pressley → Permissions.';
		}
		return $result;
	}

	/**
	 * Updates fields of one item.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update_fields( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		if ( self::is_product( $post ) && ! Settings::area_enabled( 'store' ) ) {
			return new WP_Error(
				'pressley_area_disabled',
				sprintf(
					/* translators: %s: area name, e.g. "Store". */
					__( 'The site owner has switched off “%s” for the assistant. It can be turned on in BeNexe Pressley → Permissions.', 'benexe-pressley' ),
					Guard::area_label( 'store' )
				),
				array( 'status' => 403 )
			);
		}
		$requested = isset( $input['fields'] ) && is_array( $input['fields'] ) ? $input['fields'] : array();
		if ( ! $requested || array_is_list( $requested ) ) {
			return new WP_Error( 'pressley_acf_bad_input', '"fields" must be an object of new values by field name, e.g. {"opening_hours": "12–16 h"}.', array( 'status' => 400 ) );
		}
		if ( count( $requested ) > self::MAX_FIELDS ) {
			return new WP_Error( 'pressley_acf_bad_input', sprintf( 'Change at most %d fields at once.', self::MAX_FIELDS ), array( 'status' => 400 ) );
		}

		$available = self::fields_for( $post );
		$plan      = array();

		// Check every value before anything is copied or written.
		foreach ( $requested as $selector => $value ) {
			$field = self::find_field( $available, (string) $selector );
			if ( ! $field ) {
				return new WP_Error(
					'pressley_acf_unknown_field',
					sprintf(
						'This item has no custom field called "%1$s". Its fields are: %2$s. Read them with pressley/acf-fields-get.',
						$selector,
						$available ? implode( ', ', array_slice( array_keys( $available ), 0, 40 ) ) : '(none)'
					),
					array( 'status' => 404 )
				);
			}
			if ( isset( $plan[ $field['key'] ] ) ) {
				return new WP_Error( 'pressley_acf_bad_input', sprintf( 'The field "%s" was given twice.', $field['name'] ), array( 'status' => 400 ) );
			}
			$current = \acf_get_value( $post->ID, $field );
			if ( 'group' === $field['type'] ) {
				$item = self::plan_group( $field, $value, is_array( $current ) ? $current : array() );
			} else {
				$item = self::plan_field( $field, $value, $current, (string) $field['label'] );
			}
			if ( is_wp_error( $item ) ) {
				return $item;
			}
			if ( null !== $item ) {
				$plan[ $field['key'] ] = $item;
			}
		}
		if ( ! $plan ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Nothing would change: the new values are the same as the current ones.', array( 'status' => 409 ) );
		}

		// Copy the value and the field reference of everything about to change.
		foreach ( $plan as $item ) {
			foreach ( $item['meta_keys'] as $meta_key ) {
				$protected = $change->protect( 'meta', Snapshots::meta_id( (int) $post->ID, $meta_key ) );
				if ( is_wp_error( $protected ) ) {
					return $protected;
				}
			}
		}

		// ACF would otherwise re-parent unattached media to this page, which the copy above does not cover.
		add_filter( 'acf/connect_attachment_to_post', '__return_false', 99 );
		try {
			foreach ( $plan as $item ) {
				// update_metadata() unslashes, so slash to keep backslashes the model wrote.
				\update_field( $item['field']['key'], wp_slash( $item['value'] ), $post->ID );
			}
		} finally {
			remove_filter( 'acf/connect_attachment_to_post', '__return_false', 99 );
		}

		// Describe what is stored now, after ACF's own processing.
		$lines   = array();
		$before  = array();
		$after   = array();
		$updated = array();
		$fields  = array();
		foreach ( $plan as $item ) {
			$field  = $item['field'];
			$stored = \acf_get_value( $post->ID, $field );
			if ( 'group' === $field['type'] ) {
				$stored = is_array( $stored ) ? $stored : array();
				foreach ( $item['subs'] as $sub_key => $sub ) {
					$now       = self::display( $sub['field'], $stored[ $sub_key ] ?? null );
					$lines[]   = self::line( $sub['label'], $sub['before'], $now );
					$before[]  = $sub['label'] . ': ' . $sub['before'];
					$after[]   = $sub['label'] . ': ' . $now;
					$updated[] = array(
						'field'  => $field['name'] . '.' . $sub['field']['name'],
						'label'  => $sub['label'],
						'before' => $sub['before'],
						'after'  => $now,
					);
				}
			} else {
				$now       = self::display( $field, $stored );
				$lines[]   = self::line( (string) $field['label'], $item['before'], $now );
				$before[]  = $field['label'] . ': ' . $item['before'];
				$after[]   = $field['label'] . ': ' . $now;
				$updated[] = array(
					'field'  => $field['name'],
					'label'  => (string) $field['label'],
					'before' => $item['before'],
					'after'  => $now,
				);
			}
			$fields[] = self::present( $field, $stored );
		}

		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => Guard::title( $post ),
				'before'       => implode( ' · ', $before ),
				'after'        => implode( ' · ', $after ),
				'summary'      => Differ::clip( implode( '; ', $lines ), 300 ),
			)
		);
		return array(
			'id'      => (int) $post->ID,
			'title'   => Guard::title( $post ),
			'updated' => $updated,
			'fields'  => $fields,
		);
	}

	/**
	 * Fields the assistant may see on a post, by name: those of the field
	 * groups ACF shows on it to the current user (location rules such as
	 * "Current user role" apply), minus any field the site hides with the
	 * "acf/prepare_field" filter. Values stored for fields of other groups are
	 * left out: the editor does not show them to this user either.
	 *
	 * @param WP_Post $post Post.
	 * @return array<string,array<string,mixed>>
	 */
	private static function fields_for( WP_Post $post ): array {
		$fields = array();
		foreach ( (array) \acf_get_field_groups( array( 'post_id' => $post->ID ) ) as $group ) {
			foreach ( (array) \acf_get_fields( $group ) as $field ) {
				if ( ! is_array( $field ) || ! self::holds_value( $field ) || isset( $fields[ $field['name'] ] ) || ! self::is_visible( $field ) ) {
					continue;
				}
				if ( isset( $field['sub_fields'] ) && is_array( $field['sub_fields'] ) ) {
					$field['sub_fields'] = self::visible_sub_fields( $field );
				}
				$field['_pressley_group'] = (string) ( $group['title'] ?? '' );
				$fields[ $field['name'] ] = $field;
			}
		}
		return $fields;
	}

	/**
	 * The sub-fields of a field that hold a value and are not hidden, at every depth.
	 *
	 * @param array<string,mixed> $field ACF field with sub-fields.
	 * @return array<int,array<string,mixed>>
	 */
	private static function visible_sub_fields( array $field ): array {
		$subs = array();
		foreach ( (array) ( $field['sub_fields'] ?? array() ) as $sub ) {
			if ( ! is_array( $sub ) || ! self::holds_value( $sub ) || ! self::is_visible( $sub ) ) {
				continue;
			}
			if ( isset( $sub['sub_fields'] ) && is_array( $sub['sub_fields'] ) ) {
				$sub['sub_fields'] = self::visible_sub_fields( $sub );
			}
			$subs[] = $sub;
		}
		return $subs;
	}

	/**
	 * Whether the site shows a field to the current user. Sites hide a field
	 * by returning false from the "acf/prepare_field" filter, which ACF runs
	 * before drawing it in the editor; the same filter is honoured here.
	 *
	 * @param array<string,mixed> $field ACF field.
	 */
	private static function is_visible( array $field ): bool {
		if ( function_exists( 'acf_prepare_field' ) ) {
			$prepared = \acf_prepare_field( $field );
		} else {
			$prepared = apply_filters( 'acf/prepare_field', $field ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- ACF's own hook.
		}
		return is_array( $prepared ) && ! empty( $prepared );
	}

	/**
	 * Whether a field holds a value (tabs and messages do not).
	 *
	 * @param array<string,mixed> $field ACF field.
	 */
	private static function holds_value( array $field ): bool {
		return '' !== (string) ( $field['name'] ?? '' ) && ! empty( $field['key'] ) && ! in_array( (string) ( $field['type'] ?? '' ), self::LAYOUT_TYPES, true );
	}

	/**
	 * Finds a field by name or key.
	 *
	 * @param array<string,array<string,mixed>> $fields   Fields by name.
	 * @param string                            $selector Name or key.
	 * @return array<string,mixed>|null
	 */
	private static function find_field( array $fields, string $selector ): ?array {
		if ( isset( $fields[ $selector ] ) ) {
			return $fields[ $selector ];
		}
		foreach ( $fields as $field ) {
			if ( $field['key'] === $selector ) {
				return $field;
			}
		}
		return null;
	}

	/**
	 * Finds a sub-field of a group by name or key.
	 *
	 * @param array<string,mixed> $group    Group field.
	 * @param string              $selector Name or key.
	 * @return array<string,mixed>|null
	 */
	private static function find_sub_field( array $group, string $selector ): ?array {
		foreach ( (array) ( $group['sub_fields'] ?? array() ) as $sub ) {
			if ( is_array( $sub ) && self::holds_value( $sub ) && ( $sub['name'] === $selector || $sub['key'] === $selector ) ) {
				return $sub;
			}
		}
		return null;
	}

	/**
	 * Validates a new value for a (non-group) field.
	 *
	 * @param array<string,mixed> $field   ACF field.
	 * @param mixed               $value   Value from the model.
	 * @param mixed               $current Current raw value.
	 * @param string              $label   Label used in messages and the log.
	 * @return array<string,mixed>|null|WP_Error Plan item, or null when nothing would change.
	 */
	private static function plan_field( array $field, $value, $current, string $label ) {
		$normalized = self::normalize( $field, $value, $current, $label );
		if ( is_wp_error( $normalized ) ) {
			return $normalized;
		}
		if ( self::same( $normalized, $current ) ) {
			return null;
		}
		return array(
			'field'     => $field,
			'value'     => $normalized,
			'before'    => self::display( $field, $current ),
			'meta_keys' => array( $field['name'], '_' . $field['name'] ),
		);
	}

	/**
	 * Validates new values for sub-fields of a group.
	 *
	 * @param array<string,mixed> $group   Group field.
	 * @param mixed               $value   Object of sub-field values from the model.
	 * @param array<string,mixed> $current Current raw values by sub-field key.
	 * @return array<string,mixed>|null|WP_Error Plan item, or null when nothing would change.
	 */
	private static function plan_group( array $group, $value, array $current ) {
		$label = (string) $group['label'];
		if ( ! is_array( $value ) || ! $value || array_is_list( $value ) ) {
			return new WP_Error(
				'pressley_acf_invalid',
				sprintf( '"%1$s" (%2$s) is a group: pass an object of its sub-field names and new values, e.g. {"%2$s": {"sub_field": "value"}}.', $label, $group['name'] ),
				array( 'status' => 400 )
			);
		}
		$subs   = array();
		$values = array();
		$keys   = array( $group['name'], '_' . $group['name'] );
		foreach ( $value as $selector => $sub_value ) {
			$sub = self::find_sub_field( $group, (string) $selector );
			if ( ! $sub ) {
				$names = array();
				foreach ( (array) ( $group['sub_fields'] ?? array() ) as $candidate ) {
					if ( is_array( $candidate ) && self::holds_value( $candidate ) ) {
						$names[] = $candidate['name'];
					}
				}
				return new WP_Error(
					'pressley_acf_unknown_field',
					sprintf( 'The group "%1$s" (%2$s) has no sub-field called "%3$s". Its sub-fields are: %4$s.', $label, $group['name'], $selector, $names ? implode( ', ', $names ) : '(none)' ),
					array( 'status' => 404 )
				);
			}
			$sub_label = $label . ' › ' . $sub['label'];
			if ( 'group' === $sub['type'] ) {
				return new WP_Error(
					'pressley_acf_unsupported',
					sprintf( 'The field "%1$s" (%2$s.%3$s) is a group inside a group. Pressley edits group sub-fields one level deep only, so it cannot change this field; the site owner can change it in the editor.', $sub_label, $group['name'], $sub['name'] ),
					array( 'status' => 400 )
				);
			}
			$was        = $current[ $sub['key'] ] ?? null;
			$normalized = self::normalize( $sub, $sub_value, $was, $sub_label );
			if ( is_wp_error( $normalized ) ) {
				return $normalized;
			}
			if ( self::same( $normalized, $was ) ) {
				continue;
			}
			$values[ $sub['key'] ] = $normalized;
			$subs[ $sub['key'] ]   = array(
				'field'  => $sub,
				'label'  => $sub_label,
				'before' => self::display( $sub, $was ),
			);
			$meta    = $group['name'] . '_' . $sub['name'];
			$keys[]  = $meta;
			$keys[]  = '_' . $meta;
		}
		if ( ! $values ) {
			return null;
		}
		return array(
			'field'     => $group,
			'value'     => $values,
			'subs'      => $subs,
			'before'    => '',
			'meta_keys' => $keys,
		);
	}

	/**
	 * Validates and converts a value to what ACF stores for the field type.
	 *
	 * @param array<string,mixed> $field   ACF field.
	 * @param mixed               $value   Value from the model.
	 * @param mixed               $current Current raw value.
	 * @param string              $label   Label used in messages.
	 * @return mixed|WP_Error
	 */
	private static function normalize( array $field, $value, $current, string $label ) {
		$type = (string) $field['type'];
		$name = (string) $field['name'];
		if ( ! in_array( $type, self::WRITABLE, true ) ) {
			return new WP_Error(
				'pressley_acf_unsupported',
				sprintf( 'The field "%1$s" (%2$s) is a "%3$s" field. Pressley cannot change this type of field; the site owner can change it in the editor.', $label, $name, $type ),
				array( 'status' => 400 )
			);
		}
		$invalid = static function ( string $why ) use ( $label, $name ): WP_Error {
			return new WP_Error( 'pressley_acf_invalid', sprintf( 'Nothing was changed: "%1$s" (%2$s) %3$s', $label, $name, $why ), array( 'status' => 400 ) );
		};

		$empty = null === $value || '' === $value || array() === $value;
		if ( $empty ) {
			if ( ! empty( $field['required'] ) ) {
				return $invalid( 'is required and cannot be emptied.' );
			}
			if ( 'true_false' === $type ) {
				return 0;
			}
			return in_array( $type, array( 'checkbox' ), true ) || ( 'select' === $type && ! empty( $field['multiple'] ) ) ? array() : '';
		}

		switch ( $type ) {
			case 'text':
			case 'textarea':
			case 'wysiwyg':
				if ( is_int( $value ) || is_float( $value ) ) {
					$value = (string) $value;
				}
				if ( ! is_string( $value ) ) {
					return $invalid( 'needs text.' );
				}
				$max = (int) ( $field['maxlength'] ?? 0 );
				if ( $max > 0 && Differ::length( $value ) > $max ) {
					return $invalid( sprintf( 'allows at most %d characters; the new text has %d.', $max, Differ::length( $value ) ) );
				}
				$valid = Html_Guard::validate_change( is_string( $current ) ? $current : '', $value );
				return is_wp_error( $valid ) ? $valid : $value;

			case 'number':
				return self::normalize_number( $field, $value, $invalid );

			case 'email':
				// Refuse rather than "fix" an address: sanitize_email() would silently drop characters.
				$email = is_string( $value ) ? trim( $value ) : '';
				if ( '' === $email || ! is_email( $email ) || sanitize_email( $email ) !== $email ) {
					return $invalid( 'needs a valid email address such as name@example.com, without spaces or other characters email addresses cannot contain.' );
				}
				return $email;

			case 'url':
				if ( ! is_string( $value ) ) {
					return $invalid( 'needs a web address.' );
				}
				$url   = trim( $value );
				$valid = Html_Guard::validate_url( $url );
				if ( is_wp_error( $valid ) ) {
					return $valid;
				}
				// esc_url_raw() would turn "not a url" into "http://not%20a%20url", so check the shape first.
				if ( ! preg_match( '#^https?://[^\s/?\#@]+(?:[/?\#]\S*)?$#i', $url ) ) {
					return $invalid( 'needs a full web address starting with https:// (or http://), without spaces.' );
				}
				$clean = esc_url_raw( $url, array( 'http', 'https' ) );
				if ( '' === $clean ) {
					return $invalid( 'needs a full web address starting with https:// (or http://).' );
				}
				return $clean;

			case 'true_false':
				if ( is_bool( $value ) ) {
					return $value ? 1 : 0;
				}
				if ( in_array( $value, array( 0, 1, '0', '1' ), true ) ) {
					return (int) $value;
				}
				if ( is_string( $value ) && in_array( strtolower( $value ), array( 'true', 'false' ), true ) ) {
					return 'true' === strtolower( $value ) ? 1 : 0;
				}
				return $invalid( 'needs true or false.' );

			case 'select':
			case 'radio':
			case 'checkbox':
			case 'button_group':
				return self::normalize_choice( $field, $value, $invalid );

			case 'date_picker':
				if ( ! is_string( $value ) || ! preg_match( '/^(\d{4})-?(\d{2})-?(\d{2})$/', trim( $value ), $parts ) || ! checkdate( (int) $parts[2], (int) $parts[3], (int) $parts[1] ) ) {
					return $invalid( 'needs a real date written as YYYY-MM-DD, e.g. 2026-06-21.' );
				}
				return $parts[1] . $parts[2] . $parts[3];

			case 'time_picker':
				if ( ! is_string( $value ) || ! preg_match( '/^(\d{2}):(\d{2})(?::(\d{2}))?$/', trim( $value ), $parts )
					|| (int) $parts[1] > 23 || (int) $parts[2] > 59 || (int) ( $parts[3] ?? 0 ) > 59 ) {
					return $invalid( 'needs a time written as HH:MM or HH:MM:SS (24-hour clock), e.g. 22:30.' );
				}
				return sprintf( '%s:%s:%s', $parts[1], $parts[2], $parts[3] ?? '00' );

			case 'image':
			case 'file':
				return self::normalize_attachment( $field, $value, $invalid );
		}
		return $invalid( 'cannot be changed.' );
	}

	/**
	 * Validates a number against the field's min, max and step.
	 *
	 * @param array<string,mixed> $field   ACF field.
	 * @param mixed               $value   Value from the model.
	 * @param callable            $invalid Builds the refusal.
	 * @return string|WP_Error
	 */
	private static function normalize_number( array $field, $value, callable $invalid ) {
		if ( is_bool( $value ) || ! ( is_int( $value ) || is_float( $value ) || is_string( $value ) ) ) {
			return $invalid( 'needs a number.' );
		}
		$text = is_string( $value ) ? trim( $value ) : (string) $value;
		if ( ! preg_match( '/^-?\d+(\.\d+)?$/', $text ) ) {
			return $invalid( 'needs a plain number such as 16 or 16.5.' );
		}
		$number = (float) $text;
		$min    = $field['min'] ?? '';
		$max    = $field['max'] ?? '';
		$step   = $field['step'] ?? '';
		if ( is_numeric( $min ) && $number < (float) $min ) {
			return $invalid( sprintf( 'must be at least %s; %s is too low.', $min, $text ) );
		}
		if ( is_numeric( $max ) && $number > (float) $max ) {
			return $invalid( sprintf( 'must be at most %s; %s is too high.', $max, $text ) );
		}
		if ( is_numeric( $step ) && (float) $step > 0 ) {
			$base  = is_numeric( $min ) ? (float) $min : 0.0;
			$steps = ( $number - $base ) / (float) $step;
			if ( abs( $steps - round( $steps ) ) > 1e-6 ) {
				return $invalid( sprintf( 'goes in steps of %1$s%2$s; %3$s is not allowed.', $step, is_numeric( $min ) ? sprintf( ' from %s', $min ) : '', $text ) );
			}
		}
		return $text;
	}

	/**
	 * Validates a choice (select, radio, checkbox, button group).
	 *
	 * @param array<string,mixed> $field   ACF field.
	 * @param mixed               $value   Value from the model.
	 * @param callable            $invalid Builds the refusal.
	 * @return string|string[]|WP_Error
	 */
	private static function normalize_choice( array $field, $value, callable $invalid ) {
		$choices  = is_array( $field['choices'] ?? null ) ? $field['choices'] : array();
		$multiple = 'checkbox' === $field['type'] || ( 'select' === $field['type'] && ! empty( $field['multiple'] ) );
		$allowed  = array();
		foreach ( $choices as $choice => $choice_label ) {
			$allowed[] = '"' . $choice . '"';
		}
		$list = $allowed ? implode( ', ', $allowed ) : '(none)';
		if ( is_array( $value ) && ! $multiple ) {
			return $invalid( sprintf( 'takes one choice, not a list. Allowed: %s.', $list ) );
		}
		$picked = array();
		foreach ( is_array( $value ) ? $value : array( $value ) as $item ) {
			if ( ! is_scalar( $item ) || is_bool( $item ) ) {
				return $invalid( sprintf( 'must be one of: %s.', $list ) );
			}
			$found = null;
			foreach ( $choices as $choice => $choice_label ) {
				if ( (string) $choice === (string) $item ) {
					$found = (string) $choice;
					break;
				}
			}
			if ( null === $found ) {
				// Accept a choice label typed exactly as shown.
				foreach ( $choices as $choice => $choice_label ) {
					if ( is_string( $choice_label ) && $choice_label === (string) $item ) {
						$found = (string) $choice;
						break;
					}
				}
			}
			if ( null === $found ) {
				return $invalid( sprintf( 'must be one of: %1$s. "%2$s" is not a choice of this field.', $list, (string) $item ) );
			}
			$picked[] = $found;
		}
		$picked = array_values( array_unique( $picked ) );
		return $multiple ? $picked : $picked[0];
	}

	/**
	 * Validates a media ID for an image or file field.
	 *
	 * @param array<string,mixed> $field   ACF field.
	 * @param mixed               $value   Value from the model: an ID or {"id": …}.
	 * @param callable            $invalid Builds the refusal.
	 * @return int|WP_Error
	 */
	private static function normalize_attachment( array $field, $value, callable $invalid ) {
		if ( is_array( $value ) && isset( $value['id'] ) ) {
			$value = $value['id'];
		}
		if ( ! ( is_int( $value ) || ( is_string( $value ) && ctype_digit( $value ) ) ) || (int) $value <= 0 ) {
			return $invalid( 'needs the ID of an item in the media library (see pressley/media-list).' );
		}
		$id         = (int) $value;
		$attachment = get_post( $id );
		if ( ! $attachment instanceof WP_Post || 'attachment' !== $attachment->post_type || ! current_user_can( 'read_post', $id ) ) {
			return $invalid( sprintf( 'needs an item of the media library, and there is no media item with ID %d.', $id ) );
		}
		if ( 'image' === $field['type'] && ! wp_attachment_is_image( $id ) ) {
			return $invalid( sprintf( 'needs an image, and media item %d is not an image.', $id ) );
		}
		$types = array_filter( array_map( 'trim', explode( ',', strtolower( (string) ( $field['mime_types'] ?? '' ) ) ) ) );
		if ( $types ) {
			$extension = strtolower( (string) pathinfo( (string) get_attached_file( $id ), PATHINFO_EXTENSION ) );
			if ( ! in_array( ltrim( $extension, '.' ), array_map( static fn( $type ) => ltrim( $type, '.' ), $types ), true ) ) {
				return $invalid( sprintf( 'only accepts these file types: %s.', implode( ', ', $types ) ) );
			}
		}
		return $id;
	}

	/**
	 * Whether a new value equals the stored one.
	 *
	 * @param mixed $new     Normalized new value.
	 * @param mixed $current Stored raw value.
	 */
	private static function same( $new, $current ): bool {
		if ( is_array( $new ) || is_array( $current ) ) {
			$a = array_values( array_map( 'strval', array_filter( (array) $new, 'is_scalar' ) ) );
			$b = array_values( array_map( 'strval', array_filter( (array) $current, 'is_scalar' ) ) );
			return $a === $b;
		}
		$a = null === $new ? '' : (string) $new;
		$b = ( null === $current || false === $current ) ? '' : ( is_scalar( $current ) ? (string) $current : '' );
		return $a === $b;
	}

	/**
	 * Describes a field for the model.
	 *
	 * @param array<string,mixed> $field ACF field.
	 * @param mixed               $raw   Stored raw value.
	 * @return array<string,mixed>
	 */
	private static function present( array $field, $raw ): array {
		$type = (string) $field['type'];
		$item = array(
			'label'        => (string) $field['label'],
			'name'         => (string) $field['name'],
			'key'          => (string) $field['key'],
			'type'         => $type,
			'instructions' => wp_strip_all_tags( (string) ( $field['instructions'] ?? '' ) ),
			'required'     => ! empty( $field['required'] ),
		);
		if ( isset( $field['_pressley_group'] ) && '' !== $field['_pressley_group'] ) {
			$item['field_group'] = $field['_pressley_group'];
		}

		if ( 'group' === $type ) {
			$raw  = is_array( $raw ) ? $raw : array();
			$subs = array();
			foreach ( (array) ( $field['sub_fields'] ?? array() ) as $sub ) {
				if ( is_array( $sub ) && self::holds_value( $sub ) ) {
					$described = self::present( $sub, $raw[ $sub['key'] ] ?? null );
					if ( 'group' === $sub['type'] ) {
						$described['editable'] = false;
						$described['reason']   = 'A group inside a group: Pressley edits group sub-fields one level deep only.';
						unset( $described['sub_fields'] );
					}
					$subs[] = $described;
				}
			}
			$item['editable']   = (bool) array_filter( array_column( $subs, 'editable' ) );
			$item['sub_fields'] = $subs;
			$item['how_to_set'] = sprintf( 'Pass an object of sub-field names, e.g. {"%s": {"%s": …}}.', $field['name'], $subs[0]['name'] ?? 'sub_field' );
			return $item;
		}

		if ( in_array( $type, self::HIDDEN_TYPES, true ) ) {
			$item['value']    = null;
			$item['editable'] = false;
			$item['reason']   = 'This field can hold a secret, so its value is never shown and Pressley does not change it.';
			return $item;
		}

		$item['value']    = self::model_value( $field, $raw );
		$item['editable'] = in_array( $type, self::WRITABLE, true );
		if ( ! $item['editable'] ) {
			$item['reason'] = in_array( $type, self::SHOWN_AS_STORED, true )
				? sprintf( 'Pressley cannot change "%s" fields; the site owner can change it in the editor.', $type )
				: sprintf( 'Pressley cannot change "%s" fields and does not show their values (they can contain other fields, including hidden ones); the site owner can change it in the editor.', $type );
		}

		if ( in_array( $type, self::CHOICE_TYPES, true ) ) {
			$choices = array();
			foreach ( is_array( $field['choices'] ?? null ) ? $field['choices'] : array() as $value => $label ) {
				$choices[] = array(
					'value' => (string) $value,
					'label' => is_scalar( $label ) ? (string) $label : (string) $value,
				);
			}
			$item['choices']  = $choices;
			$item['multiple'] = 'checkbox' === $type || ( 'select' === $type && ! empty( $field['multiple'] ) );
		}
		if ( 'number' === $type ) {
			foreach ( array( 'min', 'max', 'step' ) as $limit ) {
				if ( isset( $field[ $limit ] ) && is_numeric( $field[ $limit ] ) ) {
					$item[ $limit ] = 0 + $field[ $limit ];
				}
			}
		}
		if ( in_array( $type, array( 'text', 'textarea' ), true ) && ! empty( $field['maxlength'] ) ) {
			$item['maxlength'] = (int) $field['maxlength'];
		}
		if ( 'date_picker' === $type ) {
			$item['format'] = 'YYYY-MM-DD';
		}
		if ( 'time_picker' === $type ) {
			$item['format'] = 'HH:MM:SS';
		}
		if ( 'image' === $type || 'file' === $type ) {
			$item['format'] = 'media ID';
		}
		return $item;
	}

	/**
	 * A stored value in a shape the model can read and send back.
	 *
	 * @param array<string,mixed> $field ACF field.
	 * @param mixed               $raw   Stored raw value.
	 * @return mixed
	 */
	private static function model_value( array $field, $raw ) {
		$type  = (string) $field['type'];
		$empty = null === $raw || false === $raw || '' === $raw || array() === $raw;
		switch ( $type ) {
			case 'true_false':
				return ! empty( $raw );
			case 'number':
				if ( $empty || ! is_numeric( $raw ) ) {
					return null;
				}
				return 0 + $raw;
			case 'checkbox':
				return $empty ? array() : array_values( array_map( 'strval', array_filter( (array) $raw, 'is_scalar' ) ) );
			case 'select':
				if ( ! empty( $field['multiple'] ) ) {
					return $empty ? array() : array_values( array_map( 'strval', array_filter( (array) $raw, 'is_scalar' ) ) );
				}
				if ( is_array( $raw ) ) {
					$raw = reset( $raw );
				}
				return $empty || ! is_scalar( $raw ) ? null : (string) $raw;
			case 'radio':
			case 'button_group':
				return $empty || ! is_scalar( $raw ) ? null : (string) $raw;
			case 'date_picker':
				if ( is_string( $raw ) && preg_match( '/^(\d{4})-?(\d{2})-?(\d{2})/', $raw, $parts ) ) {
					return $parts[1] . '-' . $parts[2] . '-' . $parts[3];
				}
				return null;
			case 'time_picker':
				return $empty || ! is_scalar( $raw ) ? null : (string) $raw;
			case 'image':
			case 'file':
				$id = is_numeric( $raw ) ? (int) $raw : 0;
				if ( $id <= 0 || ! get_post( $id ) ) {
					return null;
				}
				$media = array(
					'id'    => $id,
					'url'   => (string) wp_get_attachment_url( $id ),
					'title' => get_the_title( $id ),
					'mime'  => (string) get_post_mime_type( $id ),
				);
				if ( 'image' === $type ) {
					$media['alt'] = (string) get_post_meta( $id, '_wp_attachment_image_alt', true );
				}
				return $media;
			case 'text':
			case 'textarea':
			case 'wysiwyg':
			case 'email':
			case 'url':
				return is_scalar( $raw ) ? (string) $raw : '';
		}
		// Other known flat types: shown as stored when small, for context only.
		// Anything else (repeater, flexible content, clone, types added by other
		// plugins) may nest a password or other hidden sub-field, so it is never shown.
		if ( $empty || ! in_array( $type, self::SHOWN_AS_STORED, true ) ) {
			return null;
		}
		$json = wp_json_encode( $raw );
		return ( false !== $json && strlen( $json ) <= 2000 ) ? $raw : null;
	}

	/**
	 * A value as a person would read it in the change log.
	 *
	 * @param array<string,mixed> $field ACF field.
	 * @param mixed               $raw   Stored raw value.
	 */
	private static function display( array $field, $raw ): string {
		$type = (string) $field['type'];
		if ( 'true_false' === $type ) {
			if ( null === $raw || '' === $raw || false === $raw ) {
				return '—';
			}
			return ! empty( $raw ) ? __( 'Yes', 'benexe-pressley' ) : __( 'No', 'benexe-pressley' );
		}
		if ( null === $raw || false === $raw || '' === $raw || array() === $raw ) {
			return '—';
		}
		switch ( $type ) {
			case 'select':
			case 'radio':
			case 'checkbox':
			case 'button_group':
				$choices = is_array( $field['choices'] ?? null ) ? $field['choices'] : array();
				$labels  = array();
				foreach ( array_filter( (array) $raw, 'is_scalar' ) as $value ) {
					$label    = $choices[ $value ] ?? $value;
					$labels[] = is_scalar( $label ) ? (string) $label : (string) $value;
				}
				return $labels ? Differ::clip( implode( ', ', $labels ), 120 ) : '—';
			case 'image':
			case 'file':
				$id    = is_numeric( $raw ) ? (int) $raw : 0;
				$title = $id ? trim( wp_strip_all_tags( get_the_title( $id ) ) ) : '';
				/* translators: %d: media ID. */
				return '' !== $title ? $title : sprintf( __( 'Media #%d', 'benexe-pressley' ), $id );
			case 'date_picker':
				$value = self::model_value( $field, $raw );
				return is_string( $value ) ? $value : '—';
			case 'wysiwyg':
			case 'textarea':
				$plain = Differ::plain( is_scalar( $raw ) ? (string) $raw : '' );
				return '' !== $plain ? Differ::clip( $plain, 120 ) : '—';
		}
		return is_scalar( $raw ) ? Differ::clip( (string) $raw, 120 ) : '—';
	}

	/**
	 * "Label: before → after" for the change log.
	 *
	 * @param string $label  Field label.
	 * @param string $before Value before.
	 * @param string $after  Value after.
	 */
	private static function line( string $label, string $before, string $after ): string {
		/* translators: 1: custom field label, 2: value before, 3: value after. */
		return sprintf( __( '%1$s: %2$s → %3$s', 'benexe-pressley' ), $label, $before, $after );
	}

	/**
	 * Whether a post is a WooCommerce product or variation.
	 *
	 * @param WP_Post $post Post.
	 */
	private static function is_product( WP_Post $post ): bool {
		return in_array( $post->post_type, array( 'product', 'product_variation' ), true );
	}
}
