"""Marketplace routes for items, transactions, and messages.

SCOPE: Zambales province only, excluding Olongapo City.
"""
from flask import Blueprint, jsonify, request, current_app
from apps.api.utils.time import utc_now
from flask_jwt_extended import jwt_required, get_jwt_identity
from datetime import datetime, timezone, timedelta
import sqlite3
from sqlalchemy import func
from sqlalchemy.exc import OperationalError as SAOperationalError, ProgrammingError as SAProgrammingError
from apps.api import db
from apps.api.models.user import User
from apps.api.models.marketplace import Item, Transaction
from apps.api.models.municipality import Municipality
from apps.api.utils import (
    verified_resident_required,
    fully_verified_required,
    adult_required,
    validate_transaction_type,
    validate_item_condition,
    validate_price,
    ValidationError,
    # Tx audit helpers
    log_tx_action,
    require_tx_role,
    assert_status,
    TransitionError,
)
from apps.api.utils.storage_handler import save_marketplace_image
from apps.api.utils.notifications import (
    queue_marketplace_pickup_details_ready,
    flush_pending_notifications,
)
from apps.api.utils.zambales_scope import (
    ZAMBALES_MUNICIPALITY_IDS,
    is_valid_zambales_municipality,
)

marketplace_bp = Blueprint('marketplace', __name__, url_prefix='/api/marketplace')

STANDARD_MARKETPLACE_CATEGORIES = (
    'Electronics',
    'Furniture',
    'Clothing',
    'Home & Garden',
    'Vehicles',
    'Services',
)
STANDARD_MARKETPLACE_CATEGORIES_LOWER = tuple(c.lower() for c in STANDARD_MARKETPLACE_CATEGORIES)
OTHER_CATEGORY_FILTER = '__other__'

# Transaction states. "Open" requests wait on the owner or the requester;
# "active" ones mean the item is promised to one resident.
OPEN_TX_STATUSES = ('pending', 'awaiting_buyer')
ACTIVE_TX_STATUSES = ('accepted', 'handed_over', 'received', 'returned', 'disputed')
MAX_LEND_DAYS = 365


def _current_user_id():
    try:
        return int(get_jwt_identity())
    except (TypeError, ValueError):
        return None


def _clean_text(value, field, max_len, required=True):
    text = value.strip() if isinstance(value, str) else ''
    label = field.replace('_', ' ').capitalize()
    if not text:
        if required:
            raise ValidationError(field, f'{label} is required')
        return None
    if len(text) > max_len:
        raise ValidationError(field, f'{label} must be at most {max_len} characters')
    return text


def _lend_terms(data, required):
    """Validate the lending period (days) and the optional security deposit."""
    days_raw = data.get('lend_duration_days')
    days = None
    if days_raw not in (None, ''):
        try:
            days = int(days_raw)
        except (TypeError, ValueError):
            raise ValidationError('lend_duration_days', 'Lending period must be a whole number of days')
        if days < 1 or days > MAX_LEND_DAYS:
            raise ValidationError('lend_duration_days', f'Lending period must be between 1 and {MAX_LEND_DAYS} days')
    elif required:
        raise ValidationError('lend_duration_days', 'Say how many days the item can be borrowed')
    deposit_raw = data.get('security_deposit')
    deposit = None
    if deposit_raw not in (None, ''):
        try:
            deposit = round(float(deposit_raw), 2)
        except (TypeError, ValueError):
            raise ValidationError('security_deposit', 'Deposit must be a number')
        if deposit < 0 or deposit > 1_000_000:
            raise ValidationError('security_deposit', 'Deposit must be between 0 and 1,000,000')
        deposit = deposit or None
    return days, deposit


def _decline_open_requests(item_id, keep_tx_id, note):
    """Decline every open request for an item except one; returns how many."""
    query = Transaction.query.filter(Transaction.item_id == item_id, Transaction.status.in_(OPEN_TX_STATUSES))
    if keep_tx_id is not None:
        query = query.filter(Transaction.id != keep_tx_id)
    declined = 0
    for other in query.all():
        other.status = 'rejected'
        other.seller_notes = note
        other.updated_at = utc_now()
        declined += 1
    return declined


def _notify_pickup_ready(tx: Transaction) -> None:
    """Best-effort notifications when seller provides pickup details."""
    try:
        buyer = db.session.get(User, tx.buyer_id)
        seller = db.session.get(User, tx.seller_id)
        item = db.session.get(Item, tx.item_id)
        queue_marketplace_pickup_details_ready(buyer=buyer, seller=seller, tx=tx, item=item)
        db.session.commit()
        flush_pending_notifications()
    except Exception as exc:
        db.session.rollback()
        current_app.logger.warning("Failed to queue marketplace pickup notifications for tx %s: %s", tx.id, exc)


@marketplace_bp.route('/items', methods=['GET'])
def list_items():
    """Get list of marketplace items with municipality scoping.

    Query params:
      - municipality_id: int (REQUIRED for guests; authenticated users auto-scoped)
      - category: string (optional filter; use "__other__" for non-standard categories)
      - transaction_type: string (optional filter)
      - status: string (default 'available')
      - page: int (default 1)
      - per_page: int (default 20)

    Municipality Scoping Rules:
      - Guest users: MUST provide municipality_id; returns empty if not provided
      - Logged-in users: Can browse items from other municipalities (discovery mode)
      - Transactions are limited to user's registered municipality (enforced separately)
      - No global/unscoped data loads by default
    """
    from flask_jwt_extended import verify_jwt_in_request, get_jwt_identity

    try:
        # Get query parameters
        municipality_id = request.args.get('municipality_id', type=int)
        category = (request.args.get('category') or '').strip()
        transaction_type = request.args.get('transaction_type')
        status = request.args.get('status', 'available')
        page = request.args.get('page', 1, type=int)
        per_page = request.args.get('per_page', 20, type=int)

        # Check if user is authenticated
        is_authenticated = False
        user_municipality_id = None
        try:
            verify_jwt_in_request(optional=True)
            user_id = get_jwt_identity()
            if user_id:
                is_authenticated = True
                user = db.session.get(User, user_id)
                if user:
                    user_municipality_id = user.municipality_id
        except Exception:
            pass

        # Municipality Scoping Enforcement:
        # - Guests without municipality_id get empty results (no global data)
        # - Logged-in users default to their municipality if no filter provided
        # - ZAMBALES SCOPE: Only allow Zambales municipalities (excluding Olongapo)
        effective_municipality_id = municipality_id
        if not effective_municipality_id:
            if is_authenticated and user_municipality_id:
                # Default to user's registered municipality
                effective_municipality_id = user_municipality_id
            else:
                # Guest without location context: return empty per scoping rules
                return jsonify({
                    'items': [],
                    'total': 0,
                    'page': page,
                    'per_page': per_page,
                    'pages': 0,
                    'message': 'Please select a municipality to view marketplace items'
                }), 200

        # ZAMBALES SCOPE: Verify municipality is valid
        if not is_valid_zambales_municipality(effective_municipality_id):
            return jsonify({
                'items': [],
                'total': 0,
                'page': page,
                'per_page': per_page,
                'pages': 0,
                'message': 'Municipality is not available in this system'
            }), 200

        # Build query with enforced municipality scoping
        query = Item.query.filter_by(is_active=True, municipality_id=effective_municipality_id)

        if category:
            if category == OTHER_CATEGORY_FILTER:
                query = query.filter(func.lower(Item.category).notin_(STANDARD_MARKETPLACE_CATEGORIES_LOWER))
            else:
                query = query.filter_by(category=category)

        if transaction_type:
            query = query.filter_by(transaction_type=transaction_type)

        if status:
            query = query.filter_by(status=status)

        # Order by most recent
        query = query.order_by(Item.created_at.desc())

        # Paginate
        paginated = query.paginate(page=page, per_page=per_page, error_out=False)

        # Include municipality_name for each item
        items_data = []
        for item in paginated.items:
            d = item.to_dict(include_user=True)
            try:
                d['municipality_name'] = item.municipality.name if item.municipality else None
            except Exception:
                d['municipality_name'] = None
            items_data.append(d)

        return jsonify({
            'items': items_data,
            'total': paginated.total,
            'page': page,
            'per_page': per_page,
            'pages': paginated.pages
        }), 200

    except (sqlite3.OperationalError, SAOperationalError, SAProgrammingError):
        # SQLite missing table/column; return empty consistent shape
        return jsonify({
            'items': [],
            'total': 0,
            'page': page if 'page' in locals() else (request.args.get('page', 1, type=int) or 1),
            'per_page': per_page if 'per_page' in locals() else (request.args.get('per_page', 20, type=int) or 20),
            'pages': 0
        }), 200
    except Exception as e:
        return jsonify({'error': 'Failed to get items', 'details': str(e)}), 500


@marketplace_bp.route('/items/<int:item_id>', methods=['GET'])
def get_item(item_id):
    """Get details of a specific item."""
    try:
        item = db.session.get(Item, item_id)

        if not item:
            return jsonify({'error': 'Item not found'}), 404

        if not item.is_active:
            return jsonify({'error': 'Item is no longer available'}), 404

        # Increment view count
        item.view_count += 1
        db.session.commit()

        return jsonify(item.to_dict(include_user=True)), 200

    except Exception as e:
        return jsonify({'error': 'Failed to get item', 'details': str(e)}), 500


@marketplace_bp.route('/items', methods=['POST'])
@jwt_required()
@fully_verified_required
def create_item():
    """Create a new marketplace item."""
    try:
        user_id = get_jwt_identity()
        user = db.session.get(User, user_id)

        if not user:
            return jsonify({'error': 'User not found'}), 404

        data = request.get_json(silent=True) or {}

        # Age gate: under 18 cannot list items
        if user.is_under_18():
            return jsonify({'error': 'You must be 18 or older to list items'}), 403

        # Validate required fields
        title = _clean_text(data.get('title'), 'title', 200)
        description = _clean_text(data.get('description'), 'description', 2000)
        category = _clean_text(data.get('category'), 'category', 50)
        pickup_location = _clean_text(data.get('pickup_location'), 'pickup_location', 200, required=False)
        for field in ('condition', 'transaction_type'):
            if not data.get(field):
                return jsonify({'error': f'{field} is required'}), 400

        # Validate transaction type and condition
        transaction_type = validate_transaction_type(data['transaction_type'])
        condition = validate_item_condition(data['condition'])

        # Sell needs a price; lend needs a lending period; donate is free.
        price = None
        lend_days = None
        deposit = None
        if transaction_type == 'sell':
            price = validate_price(data.get('price'), transaction_type)
        elif transaction_type == 'lend':
            lend_days, deposit = _lend_terms(data, required=True)

        # Require resident to have a registered municipality
        if not user.municipality_id:
            return jsonify({'error': 'Set your municipality in your profile before posting items'}), 400

        # ZAMBALES SCOPE: Verify municipality is in Zambales (excluding Olongapo)
        if not is_valid_zambales_municipality(user.municipality_id):
            return jsonify({'error': 'Your municipality is not available in this system'}), 403

        # Create item (force user's municipality/barangay); auto-approve for residents
        now = utc_now()
        item = Item(
            user_id=user_id,
            title=title,
            description=description,
            category=category,
            condition=condition,
            transaction_type=transaction_type,
            price=price,
            lend_duration_days=lend_days,
            security_deposit=deposit,
            municipality_id=user.municipality_id,
            barangay_id=user.barangay_id,
            pickup_location=pickup_location,
            images=[],
            status='available',
            approved_by=user_id,
            approved_at=now
        )

        db.session.add(item)
        db.session.commit()

        return jsonify({
            'message': 'Item created successfully',
            'item': item.to_dict()
        }), 201

    except ValidationError as e:
        return jsonify({'error': e.message, 'field': e.field}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to create item', 'details': str(e)}), 500


@marketplace_bp.route('/items/<int:item_id>', methods=['PUT'])
@jwt_required()
def update_item(item_id):
    """Update an existing item (owner only)."""
    try:
        user_id = get_jwt_identity()
        # Normalize identity to integer when possible to match DB values
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id
        item = db.session.get(Item, item_id)

        if not item:
            return jsonify({'error': 'Item not found'}), 404

        # Check ownership
        if item.user_id != uid:
            return jsonify({'error': 'You can only edit your own items'}), 403

        data = request.get_json(silent=True) or {}

        # Update allowed fields. Status changes only through the request and
        # hand-over flow, never directly.
        if 'title' in data:
            item.title = _clean_text(data['title'], 'title', 200)

        if 'description' in data:
            item.description = _clean_text(data['description'], 'description', 2000)

        if 'category' in data:
            item.category = _clean_text(data['category'], 'category', 50)

        if 'condition' in data:
            item.condition = validate_item_condition(data['condition'])

        if 'price' in data and item.transaction_type == 'sell':
            item.price = validate_price(data['price'], item.transaction_type)

        if item.transaction_type == 'lend' and ('lend_duration_days' in data or 'security_deposit' in data):
            merged = {
                'lend_duration_days': data.get('lend_duration_days', item.lend_duration_days),
                'security_deposit': data.get('security_deposit', item.security_deposit),
            }
            item.lend_duration_days, item.security_deposit = _lend_terms(merged, required=True)

        if 'pickup_location' in data:
            item.pickup_location = _clean_text(data['pickup_location'], 'pickup_location', 200, required=False)

        # Images: reorder or remove existing ones only; new photos go through /upload.
        if 'images' in data and isinstance(data['images'], list):
            current = list(item.images or [])
            kept = []
            for ref in data['images']:
                if isinstance(ref, str) and ref in current and ref not in kept:
                    kept.append(ref)
            item.images = kept

        item.updated_at = utc_now()
        db.session.commit()

        return jsonify({
            'message': 'Item updated successfully',
            'item': item.to_dict()
        }), 200

    except ValidationError as e:
        return jsonify({'error': e.message, 'field': e.field}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to update item', 'details': str(e)}), 500


@marketplace_bp.route('/items/<int:item_id>', methods=['DELETE'])
@jwt_required()
def delete_item(item_id):
    """Delete an item (soft delete)."""
    try:
        user_id = get_jwt_identity()
        # Normalize identity to integer when possible to match DB values
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id
        item = db.session.get(Item, item_id)

        if not item:
            return jsonify({'error': 'Item not found'}), 404

        # Check ownership
        if item.user_id != uid:
            return jsonify({'error': 'You can only delete your own items'}), 403

        active = Transaction.query.filter(
            Transaction.item_id == item.id, Transaction.status.in_(ACTIVE_TX_STATUSES)
        ).first()
        if active:
            return jsonify({'error': 'This item is promised to a resident. Finish or cancel that hand-over first.'}), 400

        # Soft delete; anyone still waiting is told the item was withdrawn.
        _decline_open_requests(item.id, None, 'The owner removed this listing.')
        item.status = 'cancelled'
        item.is_active = False
        item.updated_at = utc_now()
        db.session.commit()

        return jsonify({'message': 'Item deleted successfully'}), 200

    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to delete item', 'details': str(e)}), 500


@marketplace_bp.route('/my-items', methods=['GET'])
@jwt_required()
def get_my_items():
    """Get current user's items."""
    try:
        user_id = get_jwt_identity()
        # flask_jwt_extended returns identity as string in our tokens; cast safely
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id

        items = (
            Item.query
            .filter_by(user_id=uid, is_active=True)
            .order_by(Item.created_at.desc())
            .all()
        )

        return jsonify({
            'count': len(items),
            'items': [item.to_dict() for item in items]
        }), 200
    except (sqlite3.OperationalError, SAOperationalError, SAProgrammingError):
        # Missing table/column during early setups: return empty consistent shape
        return jsonify({'count': 0, 'items': []}), 200
    except Exception as e:
        return jsonify({'error': 'Failed to get items', 'details': str(e)}), 500


@marketplace_bp.route('/items/<int:item_id>/upload', methods=['POST'])
@jwt_required()
@fully_verified_required
def upload_item_image(item_id):
    """Upload an image for a marketplace item (owner only, max 5)."""
    try:
        user_id = get_jwt_identity()
        # Normalize identity to integer when possible (tokens may carry string ids)
        try:
            uid = int(user_id) if isinstance(user_id, str) else int(user_id)
        except Exception:
            uid = user_id
        item = db.session.get(Item, item_id)
        if not item:
            return jsonify({'error': 'Item not found'}), 404
        if item.user_id != uid:
            return jsonify({'error': 'Forbidden'}), 403

        if 'file' not in request.files:
            return jsonify({'error': 'No file uploaded'}), 400
        file = request.files['file']

        images = list(item.images or [])  # copy: in-place edits of a JSON column are not saved
        if len(images) >= 5:
            return jsonify({'error': 'Maximum images reached (5)'}), 400

        municipality = db.session.get(Municipality, item.municipality_id)
        municipality_slug = municipality.slug if municipality else 'unknown'

        rel_path = save_marketplace_image(file, item_id, municipality_slug)
        images.append(rel_path)
        item.images = images
        db.session.commit()

        return jsonify({'message': 'Image uploaded', 'path': rel_path, 'item': item.to_dict()}), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to upload image', 'details': str(e)}), 500


@marketplace_bp.route('/transactions', methods=['POST'])
@jwt_required()
@fully_verified_required
def create_transaction():
    """Create a transaction request (buy, borrow, or request donation)."""
    try:
        user_id = _current_user_id()
        user = db.session.get(User, user_id) if user_id else None

        if not user:
            return jsonify({'error': 'User not found'}), 404
        if user.is_under_18():
            return jsonify({'error': 'You must be 18 or older to initiate transactions'}), 403

        data = request.get_json(silent=True) or {}

        item_id = data.get('item_id')
        buyer_notes = _clean_text(data.get('notes'), 'notes', 500, required=False)

        if not item_id:
            return jsonify({'error': 'item_id is required'}), 400

        # Get item
        item = db.session.get(Item, item_id)

        if not item:
            return jsonify({'error': 'Item not found'}), 404

        if item.status != 'available':
            return jsonify({'error': 'Item is no longer available'}), 400

        # Can't transact with yourself
        if item.user_id == user_id:
            return jsonify({'error': 'You cannot transact with your own item'}), 400

        # Enforce municipality scoping: transactions only within user's registered municipality
        if not user.municipality_id or int(user.municipality_id) != int(item.municipality_id):
            return jsonify({'error': 'Transactions are limited to your municipality'}), 403

        # Several residents may ask for the same item; the owner chooses one.
        # Each resident can have only one open request per item.
        existing_mine = (
            Transaction.query
            .filter(
                Transaction.item_id == item_id,
                Transaction.buyer_id == user_id,
                Transaction.status.in_(OPEN_TX_STATUSES + ACTIVE_TX_STATUSES),
            )
            .first()
        )
        if existing_mine:
            return jsonify({'error': 'You already asked for this item'}), 400

        # Create transaction; keep item visible until seller proposes
        transaction = Transaction(
            item_id=item_id,
            buyer_id=user_id,
            seller_id=item.user_id,
            transaction_type=item.transaction_type,
            amount=item.price if item.transaction_type == 'sell' else None,
            buyer_notes=buyer_notes,
            status='pending'
        )

        db.session.add(transaction)
        db.session.commit()

        return jsonify({
            'message': 'Transaction request created successfully',
            'transaction': transaction.to_dict()
        }), 201

    except ValidationError as e:
        return jsonify({'error': e.message, 'field': e.field}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to create transaction', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/propose', methods=['POST'])
@jwt_required()
def propose_transaction(transaction_id):
    """Seller proposes pickup datetime and location; moves status to awaiting_buyer."""
    try:
        user_id = get_jwt_identity()
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id
        data = request.get_json(silent=True) or {}
        pickup_at_raw = (data.get('pickup_at') or '').strip()
        pickup_location = (data.get('pickup_location') or '').strip()
        if not pickup_at_raw:
            return jsonify({'error': 'pickup_at is required'}), 400
        if not pickup_location:
            return jsonify({'error': 'pickup_location is required'}), 400
        try:
            parsed = datetime.fromisoformat(pickup_at_raw.replace('Z', '+00:00'))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            when_utc = parsed.astimezone(timezone.utc)
        except Exception:
            return jsonify({'error': 'pickup_at must be ISO-8601'}), 400
        if when_utc <= datetime.now(timezone.utc) + timedelta(minutes=5):
            return jsonify({'error': 'pickup_at must be at least 5 minutes in the future'}), 400

        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        if tx.seller_id != uid:
            return jsonify({'error': 'Only the seller can propose pickup details'}), 403
        if tx.status != 'pending' and tx.status != 'awaiting_buyer':
            return jsonify({'error': 'Proposal not allowed in current status'}), 400
        proposed_item = db.session.get(Item, tx.item_id)
        if not proposed_item or proposed_item.status != 'available' or not proposed_item.is_active:
            return jsonify({'error': 'This item is no longer available'}), 400

        tx.pickup_at = when_utc.replace(tzinfo=None)
        tx.pickup_location = pickup_location
        tx.status = 'awaiting_buyer'
        tx.updated_at = utc_now()
        db.session.commit()
        _notify_pickup_ready(tx)
        return jsonify({'message': 'Pickup details proposed', 'transaction': tx.to_dict()}), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to propose pickup details', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/confirm', methods=['POST'])
@jwt_required()
def buyer_confirm_transaction(transaction_id):
    """Buyer confirms the proposed pickup details; reserves item and accepts."""
    try:
        user_id = get_jwt_identity()
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        if tx.buyer_id != uid:
            return jsonify({'error': 'Only the buyer can confirm'}), 403
        if tx.status != 'awaiting_buyer':
            return jsonify({'error': 'Transaction is not awaiting buyer confirmation'}), 400
        if not tx.pickup_at or not tx.pickup_location:
            return jsonify({'error': 'Pickup details are incomplete'}), 400

        # Reserve the item and accept. If another resident confirmed first, the
        # item is already reserved and this request cannot go ahead.
        item = db.session.get(Item, tx.item_id)
        if not item or not item.is_active or item.status != 'available':
            tx.status = 'rejected'
            tx.seller_notes = 'The item went to another resident.'
            tx.updated_at = utc_now()
            db.session.commit()
            return jsonify({'error': 'Sorry, this item went to another resident.'}), 409
        item.status = 'reserved'
        item.updated_at = utc_now()
        tx.status = 'accepted'
        tx.updated_at = utc_now()
        _decline_open_requests(item.id, tx.id, 'The item went to another resident.')
        db.session.commit()
        return jsonify({'message': 'Transaction accepted by buyer', 'transaction': tx.to_dict()}), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to confirm transaction', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/reject-buyer', methods=['POST'])
@jwt_required()
def buyer_reject_transaction(transaction_id):
    """Buyer rejects the proposed pickup; frees item for new requests and marks transaction rejected."""
    try:
        user_id = get_jwt_identity()
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        if tx.buyer_id != uid:
            return jsonify({'error': 'Only the buyer can reject the proposal'}), 403
        if tx.status != 'awaiting_buyer':
            return jsonify({'error': 'Transaction is not awaiting buyer confirmation'}), 400

        # Free the item for new requests
        item = db.session.get(Item, tx.item_id)
        if item and item.is_active:
            item.status = 'available'
            item.updated_at = utc_now()
        tx.status = 'rejected'
        tx.updated_at = utc_now()
        db.session.commit()
        return jsonify({'message': 'Proposal rejected. Item is available again.', 'transaction': tx.to_dict()}), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to reject proposal', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/accept', methods=['POST'])
@jwt_required()
def accept_transaction(transaction_id):
    """Legacy: Direct seller acceptance. Prefer /propose + buyer confirmation flow."""
    try:
        user_id = get_jwt_identity()
        # Normalize identity to integer when possible to match DB values
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id
        data = request.get_json(silent=True) or {}
        pickup_at_raw = (data.get('pickup_at') or '').strip()
        pickup_location = (data.get('pickup_location') or '').strip()
        if not pickup_at_raw:
            return jsonify({'error': 'pickup_at is required'}), 400
        if not pickup_location:
            return jsonify({'error': 'pickup_location is required'}), 400
        # Parse ISO datetime; accept both with 'Z' and with explicit offset
        try:
            parsed = datetime.fromisoformat(pickup_at_raw.replace('Z', '+00:00'))
            if parsed.tzinfo is None:
                # Assume UTC if no tz provided
                parsed = parsed.replace(tzinfo=timezone.utc)
            when_utc = parsed.astimezone(timezone.utc)
        except Exception:
            return jsonify({'error': 'pickup_at must be ISO-8601'}), 400
        # Require pickup to be at least 5 minutes in the future
        if when_utc <= datetime.now(timezone.utc) + timedelta(minutes=5):
            return jsonify({'error': 'pickup_at must be at least 5 minutes in the future'}), 400
        transaction = db.session.get(Transaction, transaction_id)

        if not transaction:
            return jsonify({'error': 'Transaction not found'}), 404

        # Check if seller
        if transaction.seller_id != uid:
            return jsonify({'error': 'Only the seller can accept this transaction'}), 403

        if transaction.status not in ['pending', 'awaiting_buyer']:
            return jsonify({'error': 'Transaction cannot be accepted in its current state'}), 400

        # Store details and move to awaiting_buyer to require buyer confirmation
        transaction.pickup_at = when_utc.replace(tzinfo=None)
        transaction.pickup_location = pickup_location
        transaction.status = 'awaiting_buyer'
        transaction.updated_at = utc_now()

        # Do NOT reserve item yet; reservation happens upon buyer confirmation
        try:
            item = db.session.get(Item, transaction.item_id)
            if item and item.status == 'reserved' and transaction.status == 'pending':
                # normalize any inconsistent state
                item.status = 'available'
                item.updated_at = utc_now()
        except Exception:
            pass

        db.session.commit()
        _notify_pickup_ready(transaction)

        return jsonify({'message': 'Pickup details saved. Awaiting buyer confirmation.', 'transaction': transaction.to_dict()}), 200

    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to accept transaction', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/reject', methods=['POST'])
@jwt_required()
def reject_transaction(transaction_id):
    """Reject a pending transaction request (seller only). Keeps item available for others."""
    try:
        user_id = get_jwt_identity()
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id
        transaction = db.session.get(Transaction, transaction_id)

        if not transaction:
            return jsonify({'error': 'Transaction not found'}), 404

        # Only seller can reject
        if transaction.seller_id != uid:
            return jsonify({'error': 'Only the seller can reject this transaction'}), 403

        if transaction.status != 'pending' and transaction.status != 'awaiting_buyer':
            return jsonify({'error': 'Only pending or awaiting_buyer transactions can be rejected'}), 400

        transaction.status = 'rejected'
        transaction.updated_at = utc_now()

        # Ensure item stays available for others
        try:
            item = db.session.get(Item, transaction.item_id)
            if item and item.is_active:
                # If anyone had set it otherwise, keep it available for new requests
                item.status = 'available'
                item.updated_at = utc_now()
        except Exception:
            pass

        db.session.commit()

        return jsonify({'message': 'Transaction rejected', 'transaction': transaction.to_dict()}), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to reject transaction', 'details': str(e)}), 500


@marketplace_bp.route('/my-transactions', methods=['GET'])
@jwt_required()
def get_my_transactions():
    """Get current user's transactions (as buyer or seller)."""
    try:
        user_id = get_jwt_identity()
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id

        def _enrich_tx(tx, perspective):
            """Add item details and other party name to transaction dict."""
            d = tx.to_dict()
            item = db.session.get(Item, tx.item_id)
            if item:
                d['item_title'] = item.title
                d['item_image'] = (item.images or [None])[0]
            other_id = tx.buyer_id if perspective == 'seller' else tx.seller_id
            other = db.session.get(User, other_id)
            if other:
                d['other_party_name'] = (
                    f"{other.first_name or ''} {other.last_name or ''}".strip()
                ) or other.username
            return d

        as_buyer = (
            Transaction.query
            .filter_by(buyer_id=uid)
            .order_by(Transaction.created_at.desc())
            .all()
        )
        as_seller = (
            Transaction.query
            .filter_by(seller_id=uid)
            .order_by(Transaction.created_at.desc())
            .all()
        )

        return jsonify({
            'as_buyer': [_enrich_tx(t, 'buyer') for t in as_buyer],
            'as_seller': [_enrich_tx(t, 'seller') for t in as_seller]
        }), 200
    except (sqlite3.OperationalError, SAOperationalError, SAProgrammingError):
        return jsonify({'as_buyer': [], 'as_seller': []}), 200
    except Exception as e:
        return jsonify({'error': 'Failed to get transactions', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/handover-seller', methods=['POST'])
@jwt_required()
def tx_handover_seller(transaction_id: int):
    """Seller confirms item handed over to buyer. accepted -> handed_over"""
    try:
        user_id = get_jwt_identity()
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        # Guards
        require_tx_role(tx, int(user_id), 'seller')
        assert_status(tx, ['accepted'])

        prev = tx.status
        tx.status = 'handed_over'
        tx.updated_at = utc_now()
        # For lend, capture start date at handover and the agreed return date
        if tx.transaction_type == 'lend' and not tx.borrow_start_date:
            tx.borrow_start_date = utc_now()
        if tx.transaction_type == 'lend' and not tx.borrow_end_date:
            lent_item = db.session.get(Item, tx.item_id)
            if lent_item and lent_item.lend_duration_days:
                tx.borrow_end_date = tx.borrow_start_date + timedelta(days=int(lent_item.lend_duration_days))

        db.session.commit()
        # Best-effort audit after main commit
        try:
            log_tx_action(
                tx,
                actor_id=int(user_id),
                actor_role='seller',
                action='handover_seller',
                from_status=prev,
                to_status=tx.status,
                notes=(request.get_json(silent=True) or {}).get('notes'),
                ip_address=request.remote_addr,
                user_agent=request.headers.get('User-Agent'),
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            current_app.logger.exception("Audit log write failed (log_tx_action)")
        return jsonify({'message': 'Handover marked by seller', 'transaction': tx.to_dict()}), 200
    except TransitionError as e:
        return jsonify({'error': e.message, 'field': e.field}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to mark handover', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/handover-buyer', methods=['POST'])
@jwt_required()
def tx_handover_buyer(transaction_id: int):
    """Buyer confirms they received the item. handed_over -> received"""
    try:
        user_id = get_jwt_identity()
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        require_tx_role(tx, int(user_id), 'buyer')
        assert_status(tx, ['handed_over'])

        prev = tx.status
        tx.status = 'received'
        tx.updated_at = utc_now()
        if tx.transaction_type == 'lend' and not tx.borrow_start_date:
            tx.borrow_start_date = utc_now()

        db.session.commit()
        try:
            log_tx_action(
                tx,
                actor_id=int(user_id),
                actor_role='buyer',
                action='handover_buyer',
                from_status=prev,
                to_status=tx.status,
                notes=(request.get_json(silent=True) or {}).get('notes'),
                ip_address=request.remote_addr,
                user_agent=request.headers.get('User-Agent'),
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            current_app.logger.exception("Audit log write failed (log_tx_action)")
        return jsonify({'message': 'Buyer confirmed receipt', 'transaction': tx.to_dict()}), 200
    except TransitionError as e:
        return jsonify({'error': e.message, 'field': e.field}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to confirm receipt', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/return-buyer', methods=['POST'])
@jwt_required()
def tx_return_buyer(transaction_id: int):
    """Buyer indicates they returned a lent item. received -> returned (lend only)"""
    try:
        user_id = get_jwt_identity()
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        if tx.transaction_type != 'lend':
            return jsonify({'error': 'Returns are only for lend transactions'}), 400
        require_tx_role(tx, int(user_id), 'buyer')
        assert_status(tx, ['received'])

        prev = tx.status
        tx.status = 'returned'
        tx.return_date = utc_now()
        tx.updated_at = utc_now()

        db.session.commit()
        try:
            log_tx_action(
                tx,
                actor_id=int(user_id),
                actor_role='buyer',
                action='return_buyer',
                from_status=prev,
                to_status=tx.status,
                notes=(request.get_json(silent=True) or {}).get('notes'),
                ip_address=request.remote_addr,
                user_agent=request.headers.get('User-Agent'),
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            current_app.logger.exception("Audit log write failed (log_tx_action)")
        return jsonify({'message': 'Return marked by buyer', 'transaction': tx.to_dict()}), 200
    except TransitionError as e:
        return jsonify({'error': e.message, 'field': e.field}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to mark return', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/return-seller', methods=['POST'])
@jwt_required()
def tx_return_seller(transaction_id: int):
    """Seller confirms they received the lent item back. returned -> completed (lend only)"""
    try:
        user_id = get_jwt_identity()
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        if tx.transaction_type != 'lend':
            return jsonify({'error': 'Returns are only for lend transactions'}), 400
        require_tx_role(tx, int(user_id), 'seller')
        assert_status(tx, ['returned'])

        prev = tx.status
        tx.status = 'completed'
        tx.completed_at = utc_now()
        tx.updated_at = utc_now()
        try:
            item = db.session.get(Item, tx.item_id)
            if item:
                item.status = 'available'
                item.is_active = True
                item.updated_at = utc_now()
        except Exception:
            pass

        db.session.commit()
        try:
            log_tx_action(
                tx,
                actor_id=int(user_id),
                actor_role='seller',
                action='return_seller',
                from_status=prev,
                to_status=tx.status,
                notes=(request.get_json(silent=True) or {}).get('notes'),
                ip_address=request.remote_addr,
                user_agent=request.headers.get('User-Agent'),
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            current_app.logger.exception("Audit log write failed (log_tx_action)")
        return jsonify({'message': 'Return confirmed by seller', 'transaction': tx.to_dict()}), 200
    except TransitionError as e:
        return jsonify({'error': e.message, 'field': e.field}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to confirm return', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/complete', methods=['POST'])
@jwt_required()
def tx_complete(transaction_id: int):
    """Complete sell/donate after buyer received the item. received -> completed"""
    try:
        user_id = get_jwt_identity()
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        # Either party (and only they) can complete after receipt for sell/donate
        try:
            caller = int(user_id)
        except (TypeError, ValueError):
            caller = None
        if caller not in (int(tx.buyer_id), int(tx.seller_id)):
            return jsonify({'error': 'Only the two residents in this hand-over can complete it'}), 403
        if tx.transaction_type not in ('sell', 'donate'):
            return jsonify({'error': 'Complete is only for sell/donate'}), 400
        assert_status(tx, ['received'])

        prev = tx.status
        tx.status = 'completed'
        tx.completed_at = utc_now()
        tx.updated_at = utc_now()
        try:
            item = db.session.get(Item, tx.item_id)
            if item:
                item.status = 'completed'
                item.is_active = False
                item.updated_at = utc_now()
        except Exception:
            pass

        db.session.commit()
        try:
            log_tx_action(
                tx,
                actor_id=int(user_id) if user_id is not None else None,
                actor_role='buyer' if int(user_id) == int(tx.buyer_id) else ('seller' if int(user_id) == int(tx.seller_id) else 'system'),
                action='complete',
                from_status=prev,
                to_status=tx.status,
                notes=(request.get_json(silent=True) or {}).get('notes'),
                ip_address=request.remote_addr,
                user_agent=request.headers.get('User-Agent'),
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            current_app.logger.exception("Audit log write failed (log_tx_action)")
        return jsonify({'message': 'Transaction completed', 'transaction': tx.to_dict()}), 200
    except TransitionError as e:
        return jsonify({'error': e.message, 'field': e.field}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to complete transaction', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/dispute', methods=['POST'])
@jwt_required()
def tx_dispute(transaction_id: int):
    """Either party can dispute a transaction; sets status to disputed and records notes."""
    try:
        user_id = get_jwt_identity()
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        # Only buyer or seller
        if int(user_id) not in (int(tx.buyer_id), int(tx.seller_id)):
            return jsonify({'error': 'Only buyer or seller can dispute'}), 403
        data = request.get_json(silent=True) or {}
        reason = (data.get('reason') or '').strip() or None
        reported_user_id = data.get('reported_user_id')
        try:
            reported_user_id = int(reported_user_id) if reported_user_id is not None else None
        except Exception:
            reported_user_id = None

        prev = tx.status
        tx.status = 'disputed'
        tx.updated_at = utc_now()

        db.session.commit()
        try:
            log_tx_action(
                tx,
                actor_id=int(user_id),
                actor_role='buyer' if int(user_id) == int(tx.buyer_id) else 'seller',
                action='dispute',
                from_status=prev,
                to_status=tx.status,
                notes=reason,
                ip_address=request.remote_addr,
                user_agent=request.headers.get('User-Agent'),
                metadata={
                    'reported_user_id': (reported_user_id if reported_user_id in (tx.buyer_id, tx.seller_id) else (tx.seller_id if int(user_id) == int(tx.buyer_id) else tx.buyer_id))
                },
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            current_app.logger.exception("Audit log write failed (log_tx_action)")
        return jsonify({'message': 'Transaction disputed', 'transaction': tx.to_dict()}), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': 'Failed to dispute transaction', 'details': str(e)}), 500


@marketplace_bp.route('/transactions/<int:transaction_id>/audit', methods=['GET'])
@jwt_required()
def tx_audit(transaction_id: int):
    """Return audit timeline. Visible to buyer, seller, or admin via role in JWT."""
    try:
        user_id = get_jwt_identity()
        tx = db.session.get(Transaction, transaction_id)
        if not tx:
            return jsonify({'error': 'Transaction not found'}), 404
        # Allow buyer or seller; admins handled at gateway/role level elsewhere.
        try:
            uid = int(user_id) if isinstance(user_id, str) else user_id
        except Exception:
            uid = user_id
        if uid not in (tx.buyer_id, tx.seller_id):
            # Otherwise only a superadmin, or a municipal admin of the item's municipality.
            from apps.api.utils.admin_scope import load_staff_context

            ctx = load_staff_context()
            item = db.session.get(Item, tx.item_id)
            allowed = bool(ctx) and (
                ctx['is_super']
                or (
                    ctx['role_lower'] == 'municipal_admin'
                    and item is not None
                    and item.municipality_id == ctx['municipality_id']
                )
            )
            if not allowed:
                return jsonify({'error': 'Forbidden'}), 403

        # Sort by created_at ascending
        logs = [l.to_dict() for l in sorted(tx.audit_logs, key=lambda x: x.created_at or utc_now())]
        return jsonify({'transaction': tx.to_dict(), 'audit': logs}), 200
    except Exception as e:
        return jsonify({'error': 'Failed to get audit timeline', 'details': str(e)}), 500
