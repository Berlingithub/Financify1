import React, { useState, useRef, useEffect } from 'react';
import Modal from 'components/modelScan';
import { parseReceiptWithOcr } from '../utils/receiptOcrFallback';
import { parseReceipt } from '../api/api';
import { ToastContainer, toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import {
  Button,
  Card,
  Form,
  Container,
  Row,
  Col,
  Spinner,
  Badge,
  ListGroup,
} from 'react-bootstrap';

function Scan() {
  const fileInputRef = useRef(null);
  const scanRequestIdRef = useRef(0);
  const previewUrlRef = useRef('');
  const [imagePreview, setImagePreview] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [parsedReceipt, setParsedReceipt] = useState(null);
  const [scanError, setScanError] = useState('');
  const [modalShow, setModalShow] = useState(false);
  const [selectedAmount, setSelectedAmount] = useState(null);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const notifySuccess = (message) => toast.success(message);
  const notifyFailure = (message = 'Something went wrong. Please try again.') =>
    toast.error(message);

  const handleChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const allowed =
      /\.(jpe?g|png|webp)$/i.test(file.name) ||
      ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type);
    if (!allowed) {
      const message = 'Please choose a JPEG, PNG, or WebP image';
      setScanError(message);
      notifyFailure(message);
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      const message = 'Image must be smaller than 5 MB';
      setScanError(message);
      notifyFailure(message);
      return;
    }

    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const nextPreview = URL.createObjectURL(file);
    previewUrlRef.current = nextPreview;
    setImagePreview(nextPreview);
    setSelectedFile(file);
    setParsedReceipt(null);
    setSelectedAmount(null);
    setScanError('');

    // A receipt is ready to scan as soon as it is selected. This avoids leaving
    // the user on the empty scanner screen when they reasonably expect choosing
    // a receipt to begin extraction.
    void handleScan(file);
  };

  const closeModal = () => setModalShow(false);

  const openConfirmModal = (amount) => {
    setSelectedAmount(amount);
    setModalShow(true);
  };

  const applyParsedResult = (data, successMessage) => {
    setParsedReceipt(data);
    setSelectedAmount(data.amount);
    notifySuccess(successMessage);
  };

  const handleScan = async (fileToScan = selectedFile) => {
    if (!(fileToScan instanceof File)) {
      notifyFailure('Please upload a receipt image first');
      return;
    }

    const requestId = ++scanRequestIdRef.current;
    const isCurrent = () => scanRequestIdRef.current === requestId;

    setLoading(true);
    setLoadingMessage('Running OCR locally...');
    setParsedReceipt(null);
    setScanError('');

    try {
      const ocrResult = await parseReceiptWithOcr(
        fileToScan,
        (pct) => {
          if (isCurrent()) {
            setLoadingMessage(`OCR in progress... ${pct}%`);
          }
        },
        60000
      );
      if (!isCurrent()) return;
      applyParsedResult(
        ocrResult,
        'Receipt scanned with OCR — please verify amount and details'
      );
    } catch (ocrErr) {
      if (!isCurrent()) return;
      setLoadingMessage('OCR incomplete — trying AI receipt parsing...');
      try {
        const result = await parseReceipt(fileToScan);
        if (!isCurrent()) return;
        applyParsedResult(result.data, 'Receipt parsed with AI — please verify amount and details');
      } catch (aiErr) {
        if (!isCurrent()) return;
        const aiMsg = aiErr.response?.data?.message || aiErr.message || '';
        const isModelError = /model does not support image|vision|image input/i.test(aiMsg);
        const isQuotaError = /credits|quota|billing|insufficient/i.test(aiMsg);
        const message = isModelError
          ? 'AI receipt parsing is not available with the current configuration. Please enter the transaction manually.'
          : isQuotaError
          ? 'Could not finish scanning this receipt. Please try a clearer image or enter the transaction manually.'
          : (aiMsg || ocrErr.message || 'Could not read this receipt. Please try a clearer image or enter manually.');
        setScanError(message);
        notifyFailure(message);
      }
    } finally {
      if (isCurrent()) {
        setLoading(false);
        setLoadingMessage('');
      }
    }
  };

  const handleScanSuccess = () => {
    scanRequestIdRef.current += 1;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    }
    setParsedReceipt(null);
    setSelectedFile(null);
    setImagePreview('');
    setSelectedAmount(null);
    setScanError('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const amountOptions = parsedReceipt
    ? [parsedReceipt.amount, ...(parsedReceipt.alternativeAmounts || [])].filter(
        (v, i, arr) => arr.indexOf(v) === i
      )
    : [];

  const confidenceVariant =
    parsedReceipt?.confidence === 'high'
      ? 'success'
      : parsedReceipt?.confidence === 'low'
      ? 'danger'
      : 'warning';

  const isAiSource = parsedReceipt?.source === 'openai-vision';
  const resultTitle = isAiSource ? 'AI Extraction Results' : 'OCR Extraction Results';

  return (
    <>
      <ToastContainer />
      <Container fluid>
        <Card className="text-center" border="dark">
          <Card.Header as="h3">AI Receipt Scanner</Card.Header>
          <Card.Body>
            <p className="text-muted mb-4">
              Upload a receipt photo to extract the merchant, amount, date, and payment mode
              automatically using local OCR, with AI parsing as a fallback when needed.
            </p>

            <Row className="align-items-start">
              <Col md={6}>
                <Form.Group className="mb-3 text-start">
                  <Form.Label htmlFor="receipt-file-input">
                    Upload receipt (JPEG, PNG, WebP — max 5 MB)
                  </Form.Label>
                  <input
                    id="receipt-file-input"
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    onChange={handleChange}
                    className="form-control"
                    style={{ height: 'auto', padding: '8px' }}
                  />
                  {selectedFile && (
                    <small className="text-success d-block mt-2">
                      Selected: {selectedFile.name}
                    </small>
                  )}
                  {scanError && <small className="text-danger d-block mt-2">{scanError}</small>}
                </Form.Group>

                {imagePreview && (
                  <img
                    src={imagePreview}
                    className="my-2 img-fluid rounded border"
                    style={{ maxHeight: 360 }}
                    alt="Receipt preview"
                  />
                )}

                <Button
                  className="btn-fill mt-2"
                  variant="success"
                  onClick={() => handleScan(selectedFile)}
                  disabled={!selectedFile || loading}
                >
                  {loading ? (
                    <>
                      <Spinner animation="border" size="sm" className="me-2" />
                      Scanning...
                    </>
                  ) : (
                    'Scan again'
                  )}
                </Button>
              </Col>

              <Col md={6} className="text-start">
                {loading && (
                  <div className="text-center py-5">
                    <Spinner animation="border" variant="primary" />
                    <p className="mt-3 text-muted">
                      {loadingMessage || 'Processing receipt...'}
                      <br />
                      <small>First scan may take up to 30 seconds while OCR initializes.</small>
                    </p>
                  </div>
                )}

                {!loading && parsedReceipt && (
                  <Card border={isAiSource ? 'success' : 'warning'}>
                    <Card.Header className={isAiSource ? 'bg-success text-white' : 'bg-warning'}>
                      {resultTitle}
                      <Badge bg={confidenceVariant} className="ms-2 text-uppercase">
                        {parsedReceipt.confidence} confidence
                      </Badge>
                      {!isAiSource && (
                        <Badge bg="dark" className="ms-2">
                          OCR fallback
                        </Badge>
                      )}
                    </Card.Header>
                    <Card.Body>
                      <ListGroup variant="flush" className="mb-3">
                        <ListGroup.Item>
                          <strong>Merchant:</strong> {parsedReceipt.merchant}
                        </ListGroup.Item>
                        <ListGroup.Item>
                          <strong>Amount:</strong> ₹{selectedAmount ?? parsedReceipt.amount}
                        </ListGroup.Item>
                        <ListGroup.Item>
                          <strong>Date:</strong>{' '}
                          {parsedReceipt.date || 'Not detected — you can set it manually'}
                        </ListGroup.Item>
                        <ListGroup.Item>
                          <strong>Category:</strong> {parsedReceipt.category}
                        </ListGroup.Item>
                        {parsedReceipt.paymentMode && (
                          <ListGroup.Item>
                            <strong>Payment:</strong> {parsedReceipt.paymentMode}
                          </ListGroup.Item>
                        )}
                      </ListGroup>

                      {parsedReceipt.rawText && (
                        <div className="mb-3 text-start">
                          <strong>Detected receipt text</strong>
                          <pre className="small bg-light border rounded p-2 mt-2 mb-0 text-wrap">
                            {parsedReceipt.rawText}
                          </pre>
                        </div>
                      )}

                      {amountOptions.length > 1 && (
                        <div className="mb-3">
                          <small className="text-muted d-block mb-2">
                            Multiple amounts detected — pick the correct total:
                          </small>
                          {amountOptions.map((amt) => (
                            <Button
                              key={amt}
                              size="sm"
                              variant={
                                amt === (selectedAmount ?? parsedReceipt.amount)
                                  ? 'success'
                                  : 'outline-secondary'
                              }
                              className="me-2 mb-2"
                              onClick={() => setSelectedAmount(amt)}
                            >
                              ₹{amt}{' '}
                              {amt === parsedReceipt.amount && isAiSource && '✓'}
                            </Button>
                          ))}
                        </div>
                      )}

                      <Button
                        variant="success"
                        className="btn-fill"
                        onClick={() => openConfirmModal(selectedAmount ?? parsedReceipt.amount)}
                      >
                        Confirm &amp; Add Transaction
                      </Button>
                    </Card.Body>
                  </Card>
                )}

                {!loading && !parsedReceipt && (
                  <div className="text-muted py-4">
                    <i className="fas fa-robot fa-2x mb-3 d-block" />
                    Upload a clear, well-lit receipt — scanning starts when you choose a file.
                  </div>
                )}
              </Col>
            </Row>
          </Card.Body>
        </Card>
      </Container>

      <Modal
        show={modalShow}
        onHide={closeModal}
        closeModel={closeModal}
        amount={selectedAmount}
        initialName={parsedReceipt?.merchant}
        initialCategory={parsedReceipt?.category}
        initialDate={parsedReceipt?.date || ''}
        initialPaymentMode={parsedReceipt?.paymentMode || ''}
        confidence={parsedReceipt?.confidence}
        lineItems={parsedReceipt?.lineItems}
        aiParsed={Boolean(parsedReceipt)}
        onSuccess={handleScanSuccess}
      />
    </>
  );
}

export default Scan;
